// Discord OAuth2 helpers (authorization-code flow, scope "identify"). No Next.js imports.
//
//  - `state` is a random value bound to a short-lived httpOnly cookie and verified in the callback.
//    It is never derived from user input.
//  - We only need the person's identity once, so the access token is used for a single /users/@me
//    call and then dropped. It is never stored or logged.

import { randomBytes, timingSafeEqual } from "node:crypto";

export const STATE_COOKIE = "sc_oauth_state";
export const STATE_TTL_SECONDS = 10 * 60;

const DISCORD_API = "https://discord.com/api/v10";
const REQUEST_TIMEOUT_MS = 10_000;

export function generateState(): string {
  return randomBytes(32).toString("base64url");
}

/** Constant-time comparison of the cookie state and the state Discord sends back. */
export function statesMatch(cookieState: string | null | undefined, queryState: string | null | undefined): boolean {
  if (!cookieState || !queryState) return false;
  const a = Buffer.from(cookieState, "utf8");
  const b = Buffer.from(queryState, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify");
  url.searchParams.set("state", params.state);
  return url.toString();
}

export async function exchangeCodeForToken(params: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
}): Promise<string> {
  const response = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: params.clientId,
      client_secret: params.clientSecret,
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  // Errors never include the response body or the request parameters.
  if (!response.ok) throw new Error(`Discord token exchange failed (${response.status})`);
  const body: unknown = await response.json();
  const token = typeof body === "object" && body !== null ? (body as Record<string, unknown>).access_token : undefined;
  if (typeof token !== "string" || token === "") throw new Error("Discord token response was malformed");
  return token;
}

export type DiscordIdentity = {
  discordUserId: string;
  /** Name to show in the UI. */
  username: string;
};

export async function fetchDiscordIdentity(accessToken: string): Promise<DiscordIdentity> {
  const response = await fetch(`${DISCORD_API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Discord user lookup failed (${response.status})`);
  const body: unknown = await response.json();
  const o = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const id = o.id;
  const username = typeof o.global_name === "string" && o.global_name !== "" ? o.global_name : o.username;
  if (typeof id !== "string" || !/^\d{5,25}$/.test(id) || typeof username !== "string" || username === "") {
    throw new Error("Discord user response was malformed");
  }
  return { discordUserId: id, username };
}
