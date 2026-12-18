import { timingSafeEqual } from "node:crypto";
import { connection, type NextRequest } from "next/server";
import { hazardStoreFromEnv, runHazardSnapshot } from "@/lib/hazard-snapshots";

// Covers every LGA in batches, which takes a while on a slow day (about 16 requests, a pause between each).
export const maxDuration = 300;

/**
 * GET /api/cron/hazards: grade every LGA centre's 7-day forecast and store it in `hazard_snapshots`.
 * Meant to be called about every 6 hours by a scheduler (Vercel Cron, or a host cron job running
 * `curl -H "Authorization: Bearer $CRON_SECRET" https://<your site>/api/cron/hazards`).
 *
 * Needs the header `Authorization: Bearer <CRON_SECRET>`. With CRON_SECRET unset the route refuses every call,
 * so a missing setting can never leave it open. The answer is counts only, never place names or coordinates.
 */
export async function GET(request: NextRequest) {
  await connection();
  const noStore = { "Cache-Control": "no-store" };

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json({ error: "CRON_SECRET is not set on the server." }, { status: 503, headers: noStore });
  }
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Not allowed." }, { status: 401, headers: noStore });
  }

  try {
    const summary = await runHazardSnapshot({ store: hazardStoreFromEnv() });
    // Every batch failing means nothing was refreshed: say so with a 502 so the scheduler shows the run as failed.
    const status = summary.places > 0 && summary.written === 0 && summary.noData < summary.places ? 502 : 200;
    if (summary.failedBatches > 0) console.error("[hazards] batches failed:", summary.failedBatches, summary.errors.join(" | "));
    return Response.json({ ok: status === 200, ...summary }, { status, headers: noStore });
  } catch (e) {
    console.error("[hazards] snapshot job failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "The hazard snapshot job failed." }, { status: 500, headers: noStore });
  }
}
