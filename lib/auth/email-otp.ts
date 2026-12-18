// Email sign-in codes. Server only, no Next.js imports, so it can be tried from a plain script.
//
// Supabase Auth makes, emails and checks the codes (its "email OTP" flow). This app stores no codes and sends
// no mail itself: it calls Supabase Auth's REST API with plain fetch (no extra dependency) and uses the answer
// to learn one thing, "did this person prove they own this address?". What a verified email means (find or
// create an account, or add it to one) is decided in accounts.ts, and the session cookie is still our own
// (session.ts). The Supabase session that comes back from a check is thrown away straight away.
//
// Which emails go out, from whom and how fast is set in the Supabase dashboard (templates, SMTP, limits).
// See env.example for the checklist.
//
// Locally, with SUPABASE_ANON_KEY empty, a console version prints the code instead of emailing it, so
// sign-in can be tried with no email setup. In production a missing key is an error, never a silent skip.

import { randomInt } from "node:crypto";

export const CODE_LENGTH = 6;

export type SendCodeResult = { ok: true } | { ok: false; reason: "wait" | "limit" };
export type VerifyCodeResult = { ok: true } | { ok: false; reason: "invalid" | "limited" };

export interface EmailOtp {
  /** Email a fresh code to this (already normalized) address. Throws when it could not be sent. */
  sendCode(email: string): Promise<SendCodeResult>;
  /**
   * Check a code for this address. A wrong, expired or used code all give "invalid", so the reply says nothing
   * about which it was. "limited" means too many tries. Throws when the check could not be made at all.
   */
  verifyCode(email: string, rawCode: unknown): Promise<VerifyCodeResult>;
}

/** The code with spaces removed, or null when what was typed cannot be a code. */
export function cleanCode(raw: unknown): string | null {
  const code = typeof raw === "string" ? raw.replace(/\s+/g, "") : "";
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code) ? code : null;
}

// ---------------------------------------------------------------------------------------------
// Supabase Auth
// ---------------------------------------------------------------------------------------------

export type SupabaseOtpConfig = {
  url: string; // https://xxxx.supabase.co
  key: string; // the PUBLISHABLE key (sb_publishable_... or the legacy anon JWT), never the secret key
  fetch?: typeof fetch;
};

const REQUEST_TIMEOUT_MS = 10_000;
const LOGOUT_TIMEOUT_MS = 3_000;

type Reply = { ok: boolean; status: number; json: Record<string, unknown> };

const text = (v: unknown): string => (typeof v === "string" ? v : "");

export function createSupabaseEmailOtp(config: SupabaseOtpConfig): EmailOtp {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/auth/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;

  // New-style keys (sb_publishable_...) go only in the apikey header. Legacy JWT keys also need Authorization.
  const keyHeaders: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  async function post(path: string, body: unknown, options: { bearer?: string; timeoutMs?: number } = {}): Promise<Reply> {
    const headers: Record<string, string> = { ...keyHeaders, "Content-Type": "application/json", Accept: "application/json" };
    if (options.bearer) headers.Authorization = `Bearer ${options.bearer}`;
    const res = await doFetch(`${base}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
    let json: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(await res.text());
      if (typeof parsed === "object" && parsed !== null) json = parsed as Record<string, unknown>;
    } catch {
      // An empty or non-JSON body: the status alone tells the story.
    }
    return { ok: res.ok, status: res.status, json };
  }

  // Errors never include the address or the code, only Supabase's own error code, so logs stay free of both.
  const describe = (what: string, reply: Reply): string =>
    `Supabase Auth ${what} (${reply.status}${text(reply.json.error_code) ? ` ${text(reply.json.error_code)}` : ""})`;

  return {
    async sendCode(email) {
      // create_user: a new address signs up with the same step, as it did before.
      const reply = await post("otp", { email, create_user: true });
      if (reply.ok) return { ok: true };
      if (reply.status === 429) {
        // "For security purposes, you can only request this after N seconds" is the per-address pause.
        // Anything else at 429 is a wider limit (emails per hour for the whole project, or per address).
        const message = text(reply.json.msg) || text(reply.json.message);
        return { ok: false, reason: /after \d+ seconds?/i.test(message) ? "wait" : "limit" };
      }
      throw new Error(describe("could not send the code", reply));
    },

    async verifyCode(email, rawCode) {
      const token = cleanCode(rawCode);
      if (!token) return { ok: false, reason: "invalid" };

      const reply = await post("verify", { type: "email", email, token });
      if (reply.status === 429) return { ok: false, reason: "limited" };
      // A bad key or an outage is our problem, not a wrong code: do not tell the person their code is wrong.
      if (reply.status === 401 || reply.status >= 500) throw new Error(describe("could not check the code", reply));
      if (!reply.ok) return { ok: false, reason: "invalid" };

      // The check passed. All we wanted was the proof, so end the Supabase session it opened (best effort).
      const accessToken = text(reply.json.access_token);
      if (accessToken) {
        await post("logout?scope=local", {}, { bearer: accessToken, timeoutMs: LOGOUT_TIMEOUT_MS }).catch(() => undefined);
      }

      // Belt and braces: the address Supabase says it confirmed must be the one we asked about.
      const user = reply.json.user;
      const confirmed = typeof user === "object" && user !== null ? text((user as Record<string, unknown>).email).trim().toLowerCase() : "";
      if (confirmed && confirmed !== email) return { ok: false, reason: "invalid" };
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Console version, for local development only
// ---------------------------------------------------------------------------------------------

export const CONSOLE_CODE_TTL_MS = 10 * 60 * 1000;
export const CONSOLE_MAX_ATTEMPTS = 5;
export const CONSOLE_COOLDOWN_MS = 30 * 1000;

/** Prints the code in the server console instead of emailing it. Codes live in memory and last 10 minutes. */
export function createConsoleEmailOtp(options: { now?: () => number; log?: (line: string) => void } = {}): EmailOtp {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  const live = new Map<string, { code: string; sentAt: number; expiresAt: number; attempts: number }>();

  return {
    async sendCode(email) {
      const t = now();
      const old = live.get(email);
      if (old && t - old.sentAt < CONSOLE_COOLDOWN_MS) return { ok: false, reason: "wait" };
      const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
      live.set(email, { code, sentAt: t, expiresAt: t + CONSOLE_CODE_TTL_MS, attempts: 0 });
      log(`[email] Supabase email is not set up here, so the sign-in code is printed instead of sent.\nTo: ${email}\nCode: ${code}`);
      return { ok: true };
    },

    async verifyCode(email, rawCode) {
      const code = cleanCode(rawCode);
      const entry = live.get(email);
      if (!code || !entry || entry.expiresAt <= now() || entry.attempts >= CONSOLE_MAX_ATTEMPTS) return { ok: false, reason: "invalid" };
      entry.attempts += 1;
      if (entry.code !== code) return { ok: false, reason: "invalid" };
      live.delete(email); // works once
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------------------------

/**
 * Supabase Auth when SUPABASE_URL and SUPABASE_ANON_KEY are set. Otherwise the console version outside
 * production, and an error that names the missing variables in production.
 */
export function createEmailOtpFromEnv(env: Record<string, string | undefined> = process.env): EmailOtp {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_ANON_KEY?.trim();
  if (url && key) return createSupabaseEmailOtp({ url, key });

  if (env.NODE_ENV === "production") {
    const fail = async (): Promise<never> => {
      throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set to send sign-in codes. See env.example.");
    };
    return { sendCode: fail, verifyCode: fail };
  }

  console.warn("[auth] SUPABASE_ANON_KEY is not set, so sign-in codes are printed in this console instead of emailed.");
  return createConsoleEmailOtp();
}
