// Where sign-in and sign-out send the person afterwards. Only pages on this list are ever used, so a crafted
// ?next= value can never turn the sign-in flow into an open redirect. No Next.js imports.

const ALLOWED = ["/connect", "/dashboard", "/farms", "/profile"] as const;

export type AfterAuthPath = (typeof ALLOWED)[number];

/** A short-lived cookie that remembers where sign-in started, across the trip to Discord and back. */
export const NEXT_COOKIE = "sc_oauth_next";

/** Anything that is not exactly an allowed page falls back to /connect, the page sign-in always used. */
export function safeNext(value: string | null | undefined): AfterAuthPath {
  return (ALLOWED as readonly string[]).includes(value ?? "") ? (value as AfterAuthPath) : "/connect";
}

/**
 * The sign-in page address for a signed-out visitor, remembering where to come back to. A `?error=` code from a
 * failed sign-in is carried along so the sign-in page can show it (the page only shows codes it knows).
 */
export function signInUrl(next: AfterAuthPath, error?: string | string[] | undefined): string {
  const query = new URLSearchParams({ next });
  if (typeof error === "string" && /^[a-z_]{1,32}$/.test(error)) query.set("error", error);
  return `/signin?${query.toString()}`;
}
