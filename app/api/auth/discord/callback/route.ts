import { connection, NextResponse, type NextRequest } from "next/server";
import { LinkError, signInWithDiscord } from "@/lib/auth/accounts";
import { authDepsFromEnv } from "@/lib/auth/auth-store";
import { STATE_COOKIE, exchangeCodeForToken, fetchDiscordIdentity, statesMatch } from "@/lib/auth/discord-oauth";
import { getAuthEnv } from "@/lib/auth/env";
import { NEXT_COOKIE, safeNext } from "@/lib/auth/redirect";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions, verifySessionToken } from "@/lib/auth/session";

const cookieClear = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/auth/discord",
  maxAge: 0,
};

/**
 * Discord redirects here with ?code&state. We check `state` against the cookie set at the start, exchange the
 * code for the person's identity, and set the session cookie.
 *
 * If the person is already signed in (for example with an email code), this CONNECTS Discord to that account
 * instead of starting a new one, and merges the two when the Discord ID already had an account of its own.
 */
export async function GET(request: NextRequest) {
  await connection();
  const env = getAuthEnv();

  // Where sign-in started (the dashboard or the Connect page). Only allow-listed pages are ever used.
  const next = safeNext(request.cookies.get(NEXT_COOKIE)?.value);

  // Redirects are built from the configured origin, never from request headers.
  const fail = (code: string) => {
    const response = NextResponse.redirect(new URL(`${next}?error=${code}`, env.origin));
    response.cookies.set(STATE_COOKIE, "", cookieClear);
    response.cookies.set(NEXT_COOKIE, "", cookieClear);
    return response;
  };

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return fail("denied");
  if (!statesMatch(request.cookies.get(STATE_COOKIE)?.value, params.get("state"))) return fail("state");

  const code = params.get("code");
  if (!code) return fail("oauth");

  let identity;
  try {
    const accessToken = await exchangeCodeForToken({
      clientId: env.clientId,
      clientSecret: env.clientSecret,
      redirectUri: env.redirectUri,
      code,
    });
    identity = await fetchDiscordIdentity(accessToken);
  } catch (err) {
    console.error("[auth] discord oauth failed:", err instanceof Error ? err.message : "unknown error");
    return fail("oauth");
  }

  // Signed in already? Then this is "connect Discord", not a new sign-in.
  const existingToken = request.cookies.get(SESSION_COOKIE)?.value;
  const current = existingToken ? verifySessionToken(existingToken, env.sessionSecret) : null;

  let account;
  try {
    ({ account } = await signInWithDiscord(authDepsFromEnv(), identity, current?.aid ?? null));
  } catch (err) {
    if (err instanceof LinkError) return fail(err.code);
    console.error("[auth] discord sign-in failed:", err instanceof Error ? err.message : "unknown error");
    return fail("oauth");
  }

  const response = NextResponse.redirect(new URL(next, env.origin));
  response.cookies.set(
    SESSION_COOKIE,
    createSessionToken({ accountId: account.id, displayName: account.displayName }, env.sessionSecret),
    sessionCookieOptions,
  );
  response.cookies.set(STATE_COOKIE, "", cookieClear);
  response.cookies.set(NEXT_COOKIE, "", cookieClear);
  return response;
}
