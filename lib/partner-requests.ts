// Partner and contact requests from the landing page form. Stored in the partner_requests table
// (supabase/schema.sql). Server-side only: it uses the service key, which bypasses row level security.
// Never import this from browser code.

import { normalizeEmail } from "./auth/accounts";
import { MAX_MESSAGE, MAX_NAME, MAX_ORGANISATION, PARTNER_KINDS, type PartnerKind } from "./partner-kinds";

export type PartnerRequest = {
  name: string;
  organisation: string;
  email: string;
  kind: PartnerKind;
  message: string;
};

export type ValidationResult = { ok: true; value: PartnerRequest } | { ok: false; error: string };

const isKind = (v: unknown): v is PartnerKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(PARTNER_KINDS, v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Checks the form body and returns clean values, or a message the person can act on. */
export function validatePartnerRequest(body: unknown): ValidationResult {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const name = text(b.name);
  const organisation = text(b.organisation);
  const message = text(b.message);
  const email = normalizeEmail(b.email);

  if (!name) return { ok: false, error: "Enter your name." };
  if (name.length > MAX_NAME) return { ok: false, error: `Keep your name under ${MAX_NAME} characters.` };
  if (organisation.length > MAX_ORGANISATION) return { ok: false, error: `Keep the organisation name under ${MAX_ORGANISATION} characters.` };
  if (!email) return { ok: false, error: "Enter a valid email address so we can reply." };
  if (!isKind(b.kind)) return { ok: false, error: "Choose what best describes you." };
  if (!message) return { ok: false, error: "Tell us a little about what you have in mind." };
  if (message.length > MAX_MESSAGE) return { ok: false, error: `Keep your message under ${MAX_MESSAGE} characters.` };

  return { ok: true, value: { name, organisation, email, kind: b.kind, message } };
}

/** Whether requests can be saved: the same Supabase settings the rest of the app uses. */
export function partnerStorageConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY);
}

/** Saves one request. Throws on a storage failure (an outage or a bug, not a mistake by the person). */
export async function savePartnerRequest(
  request: PartnerRequest,
  env: Record<string, string | undefined> = process.env,
  doFetch: typeof fetch = fetch,
): Promise<void> {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = env.SUPABASE_SERVICE_KEY?.trim();
  if (!url || !key) throw new Error("Supabase is not configured.");

  // New-style keys (sb_secret_...) go only in the apikey header; legacy JWT keys also need Authorization.
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  const res = await doFetch(`${url}/rest/v1/partner_requests`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(request),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Supabase POST partner_requests failed (${res.status}): ${detail.slice(0, 300)}`);
  }
}
