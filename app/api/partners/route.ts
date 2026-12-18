import { connection } from "next/server";
import { rejectCrossOrigin } from "@/lib/auth/current-user";
import { partnerStorageConfigured, savePartnerRequest, validatePartnerRequest } from "@/lib/partner-requests";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The landing page's "Partner with us" form. Body: { name, organisation, email, kind, message, website }.
 * `website` is a trap field: people never see it, so a value there means a bot, and the request is dropped
 * with the same "ok" answer a real one gets.
 *
 * Open to anyone (no sign-in), so it only ever writes one row into partner_requests and never reads anything.
 */
export async function POST(request: Request) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send the form as JSON." }, { status: 400 });
  }

  if (typeof body === "object" && body !== null && typeof (body as Record<string, unknown>).website === "string" && (body as Record<string, unknown>).website !== "") {
    return Response.json({ ok: true }, { headers: NO_STORE });
  }

  const checked = validatePartnerRequest(body);
  if (!checked.ok) return Response.json({ error: checked.error }, { status: 400, headers: NO_STORE });

  if (!partnerStorageConfigured()) {
    return Response.json({ error: "The form is not available right now. Please email us instead." }, { status: 503, headers: NO_STORE });
  }

  try {
    await savePartnerRequest(checked.value);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("[partners] could not save request:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not send your message. Please try again, or email us." }, { status: 502, headers: NO_STORE });
  }
}
