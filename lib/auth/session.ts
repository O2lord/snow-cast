// Signed session tokens for the website. No Next.js imports (cookie handling is in current-user.ts).
//
// Token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, payload)).
// The payload holds the account ID and a display name. It is signed, not encrypted, so nothing sensitive goes
// in it (no email). Who the person is, and which farms are theirs, is looked up from the account on every request
// (see current-user.ts), so linking Discord or merging two accounts takes effect at once and never leaves a
// session pointing at the wrong farms.

import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const isProduction = process.env.NODE_ENV === "production";

/** `__Host-` pins the cookie to this exact host and requires Secure and path=/. */
export const SESSION_COOKIE = isProduction ? "__Host-sc_session" : "sc_session";

export const sessionCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  // Lax so the cookie is sent when Discord redirects back to us.
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_TTL_SECONDS,
};

const MAX_TOKEN_LENGTH = 1024;

export type SessionPayload = {
  /** Account ID (uuid) */
  aid: string;
  /** Display name */
  name: string;
  /** Issued at, unix seconds */
  iat: number;
  /** Expires at, unix seconds */
  exp: number;
};

function hmac(data: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(data).digest();
}

function isPayload(v: unknown): v is SessionPayload {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.aid === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.aid) &&
    typeof o.name === "string" &&
    typeof o.iat === "number" &&
    Number.isFinite(o.iat) &&
    typeof o.exp === "number" &&
    Number.isFinite(o.exp)
  );
}

export function createSessionToken(
  identity: { accountId: string; displayName: string },
  secret: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = SESSION_TTL_SECONDS,
): string {
  const iat = Math.floor(nowMs / 1000);
  const payload: SessionPayload = { aid: identity.accountId, name: identity.displayName.slice(0, 80), iat, exp: iat + ttlSeconds };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${hmac(body, secret).toString("base64url")}`;
}

/** The payload if the token is authentic and unexpired, otherwise null. */
export function verifySessionToken(token: string, secret: string, nowMs: number = Date.now()): SessionPayload | null {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;

  const expected = hmac(body, secret);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!isPayload(payload)) return null;
  if (payload.exp <= Math.floor(nowMs / 1000)) return null;
  return payload;
}
