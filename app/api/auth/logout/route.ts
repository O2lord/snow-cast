import { connection, NextResponse } from "next/server";
import { rejectCrossOrigin } from "@/lib/auth/current-user";
import { getAuthEnv } from "@/lib/auth/env";
import { safeNext } from "@/lib/auth/redirect";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";

/**
 * Signs out by clearing the session cookie. POST so a link or image on another site cannot trigger it.
 * `?next=/dashboard` returns to the dashboard's sign-in card; anything else returns to /connect.
 */
export async function POST(request: Request) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const next = safeNext(new URL(request.url).searchParams.get("next"));
  const response = NextResponse.redirect(new URL(next, getAuthEnv().origin), 303);
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return response;
}
