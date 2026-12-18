// Web sign-in settings, read from the environment when first needed. Server only.
// A missing value throws a message that names the variable (never its value), so a bad deploy is easy to fix.

export type AuthEnv = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  sessionSecret: string;
  /** Where the site lives, taken from the redirect URI. Redirects are built from this, never from request headers. */
  origin: string;
};

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set. See env.example.`);
  return v;
}

export function getAuthEnv(): AuthEnv {
  const redirectUri = need("DISCORD_REDIRECT_URI");
  let origin: string;
  try {
    origin = new URL(redirectUri).origin;
  } catch {
    throw new Error("DISCORD_REDIRECT_URI is not a valid URL. See env.example.");
  }
  const sessionSecret = need("SESSION_SECRET");
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters. See env.example.");
  return {
    clientId: need("DISCORD_CLIENT_ID"),
    clientSecret: need("DISCORD_CLIENT_SECRET"),
    redirectUri,
    sessionSecret,
    origin,
  };
}

/** The MCP address shown on the Connect page, or null if MCP_PUBLIC_URL is not set. No trailing slash. */
export function getMcpPublicUrl(): string | null {
  const v = process.env.MCP_PUBLIC_URL?.trim();
  return v ? v.replace(/\/+$/, "") : null;
}
