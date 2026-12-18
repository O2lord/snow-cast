// The signed-in person, for route handlers and server components. Uses Next.js cookies, so this file
// is for the web app only (the bot and the MCP handler do not import it).
//
// With Cache Components, reading cookies and the clock must happen at request time, so pages that call
// getCurrentUser() must sit behind a <Suspense> boundary.

import { cookies } from "next/headers";
import { connection } from "next/server";
import { ownerIdOf } from "./accounts";
import { authDepsFromEnv } from "./auth-store";
import { getAuthEnv } from "./env";
import { SESSION_COOKIE, verifySessionToken } from "./session";

export type CurrentUser = {
  accountId: string;
  /** Who owns the farms and tokens: the Discord user ID, or "acct_..." for an email-only account. */
  ownerId: string;
  /** Name to show in the UI. */
  username: string;
  email: string | null;
  discordConnected: boolean;
  /** Listed in ADMIN_OWNER_IDS. Only decides whether the Admin link shows; /admin checks it again on the server. */
  isAdmin: boolean;
};

/** ADMIN_OWNER_IDS is a comma-separated list of Discord user IDs or "acct_..." ids. Unset means nobody. */
export function isAdminOwner(ownerId: string): boolean {
  const admins = (process.env.ADMIN_OWNER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return admins.includes(ownerId);
}

// The account is read on every call (not copied into the cookie), so connecting Discord, adding an email or
// merging two accounts changes what the person sees immediately, on every device.
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  await connection(); // expiry is checked against the clock
  const session = verifySessionToken(token, getAuthEnv().sessionSecret);
  if (!session) return null;
  const account = await authDepsFromEnv().accounts.getById(session.aid);
  if (!account) return null; // deleted, or merged into another account
  const ownerId = ownerIdOf(account);
  return {
    accountId: account.id,
    ownerId,
    username: account.displayName || account.email || "Farmer",
    email: account.email,
    discordConnected: account.discordUserId !== null,
    isAdmin: isAdminOwner(ownerId),
  };
}

export function unauthorizedResponse(): Response {
  return Response.json({ error: "Sign in first." }, { status: 401 });
}

/**
 * Whether a request that changes something came from our own pages. A browser always sends Origin on
 * these requests, so a different value is refused. With neither Origin nor Sec-Fetch-Site the caller is
 * not a browser (curl, a script): it has no ambient cookie to abuse and still needs a valid session.
 * The session cookie is SameSite=Lax, which already blocks most cross-site POSTs; this is a second layer.
 */
export function rejectCrossOrigin(request: Request): Response | null {
  const allowed = getAuthEnv().origin;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const ok = origin !== null ? origin === allowed : site !== null ? site === "same-origin" || site === "none" : true;
  return ok ? null : Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
}
