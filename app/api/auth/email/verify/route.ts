import { connection, NextResponse, type NextRequest } from "next/server";
import { attachEmail, LinkError, normalizeEmail, signInWithEmail } from "@/lib/auth/accounts";
import { authDepsFromEnv } from "@/lib/auth/auth-store";
import { rejectCrossOrigin } from "@/lib/auth/current-user";
import { getAuthEnv } from "@/lib/auth/env";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions, verifySessionToken } from "@/lib/auth/session";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Step 2 of email sign-in. Body: { email, code, purpose? }. Supabase Auth checks the code; the session cookie is ours.
 *  - purpose "signin" (the default): the code proves the email, and the person is signed in to the account
 *    with that email, created on first use.
 *  - purpose "add": the person is already signed in (for example with Discord) and adds this email to their
 *    account. If the email already has an account of its own, the two are merged.
 *
 * A wrong, expired, used or over-guessed code all get the same answer.
 */
export async function POST(request: NextRequest) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return Response.json({ error: "Send the email and code as JSON." }, { status: 400 });
  }

  const email = normalizeEmail(body.email);
  if (!email) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  const purpose = body.purpose === "add" ? "add" : "signin";

  const env = getAuthEnv();
  const deps = authDepsFromEnv();

  // "add" needs a signed-in person. Check before spending a guess on the code.
  let currentAccountId: string | null = null;
  if (purpose === "add") {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    currentAccountId = (token ? verifySessionToken(token, env.sessionSecret) : null)?.aid ?? null;
    if (!currentAccountId) return Response.json({ error: "Sign in first." }, { status: 401 });
  }

  try {
    const checked = await deps.otp.verifyCode(email, body.code);
    if (!checked.ok) {
      if (checked.reason === "limited") {
        return Response.json({ error: "Too many tries. Please wait a few minutes and try again." }, { status: 429, headers: NO_STORE });
      }
      return Response.json({ error: "That code is wrong or has expired." }, { status: 400, headers: NO_STORE });
    }

    const { account, merged } =
      purpose === "add"
        ? await attachEmail(deps, currentAccountId!, email)
        : { ...(await signInWithEmail(deps, email)), merged: false };

    const response = NextResponse.json({ ok: true, merged }, { headers: NO_STORE });
    response.cookies.set(
      SESSION_COOKIE,
      createSessionToken({ accountId: account.id, displayName: account.displayName }, env.sessionSecret),
      sessionCookieOptions,
    );
    return response;
  } catch (e) {
    if (e instanceof LinkError) return Response.json({ error: e.message }, { status: 409, headers: NO_STORE });
    console.error("[auth] email verify failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not sign you in. Please try again." }, { status: 500 });
  }
}
