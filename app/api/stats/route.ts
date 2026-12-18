import { connection } from "next/server";
import { createStatsReader, type Stats } from "@/lib/stats";

/**
 * GET /api/stats: aggregate numbers for the landing page and the impact view, for anyone (no sign-in).
 * Counts only (farms, plantings, alerts sent, LGAs covered): never a name, a place or an ID of a farmer.
 * Kept in this server's memory for 5 minutes, so visitors cannot multiply database reads. When the database is not
 * configured or a read fails, the answer is 503 with no numbers, and the page shows nothing rather than a made-up zero.
 */

const TTL_MS = 5 * 60_000;
let cached: { at: number; stats: Stats } | null = null;
let building: Promise<Stats> | null = null;

export async function GET() {
  await connection();

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return Response.json({ error: "Stats are not available." }, { status: 503, headers: { "Cache-Control": "no-store" } });

  try {
    let stats: Stats;
    if (cached && Date.now() - cached.at < TTL_MS) {
      stats = cached.stats;
    } else {
      // Visitors who arrive while a read is running share it.
      if (!building) {
        const promise = createStatsReader({ url, key })();
        building = promise;
        promise
          .then((s) => {
            cached = { at: Date.now(), stats: s };
          })
          .catch(() => {})
          .finally(() => {
            if (building === promise) building = null;
          });
      }
      stats = await building;
    }
    return Response.json(stats, { headers: { "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600" } });
  } catch (e) {
    console.error("[stats] read failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Stats are not available." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
