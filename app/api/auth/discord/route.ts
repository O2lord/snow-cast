import { connection, NextResponse, type NextRequest } from "next/server";
import { getAuthEnv } from "@/lib/auth/env";
import { STATE_COOKIE, STATE_TTL_SECONDS, buildAuthorizeUrl, generateState } from "@/lib/auth/discord-oauth";
import { NEXT_COOKIE, safeNext } from "@/lib/auth/redirect";

/**
 * Starts sign-in: sets a random `state` cookie and sends the person to Discord.
 * `?next=/dashboard` remembers that the person should come back to the dashboard. Any other value means /connect.
 */
export async function GET(request: NextRequest) {
  await connection();
  const env = getAuthEnv();
  const state = generateState();

  const response = NextResponse.redirect(
    buildAuthorizeUrl({ clientId: env.clientId, redirectUri: env.redirectUri, state }),
  );
  const cookie = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/auth/discord",
    maxAge: STATE_TTL_SECONDS,
  };
  response.cookies.set(STATE_COOKIE, state, cookie);
  response.cookies.set(NEXT_COOKIE, safeNext(request.nextUrl.searchParams.get("next")), cookie);
  return response;
}
