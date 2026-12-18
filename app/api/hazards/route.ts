import { connection } from "next/server";
import { hazardReaderFromEnv } from "@/lib/hazard-snapshots";
import type { HazardKind, HazardLevel } from "@/lib/hazards";

/**
 * GET /api/hazards: the newest hazard level of every LGA (heat, heavy rain, no-rain spell), for the public map.
 * It is about places and weather only. It holds no farm, farmer or crop data. An LGA with no reading is simply left out
 * (never shown as "none"), so the map can draw it as "no data".
 *
 * Kept in this server's memory for 15 minutes (the job refreshes about every 6 hours). If the database is not set up
 * or a read fails, the answer is 503 with no levels.
 */

const TTL_MS = 15 * 60_000;

type Entry = { id: string; name: string; state: string | null } & Partial<Record<HazardKind, HazardLevel>>;
type Body = { forecastStarts: string | null; computedAt: string | null; lgas: Entry[] };

let cached: { at: number; body: Body } | null = null;
let building: Promise<Body> | null = null;

async function build(): Promise<Body> {
  const reader = hazardReaderFromEnv();
  const [lgas, rows] = await Promise.all([reader.listLgas(), reader.latestAll()]);
  const byPlace = new Map<string, Entry>();
  for (const l of lgas) byPlace.set(l.id, { id: l.id, name: l.name, state: l.state });

  const covered = new Set<string>();
  let forecastStarts: string | null = null;
  let computedAt: string | null = null;
  for (const r of rows) {
    const e = byPlace.get(r.place_id);
    if (!e) continue;
    e[r.kind] = r.level;
    covered.add(r.place_id);
    if (!forecastStarts || r.as_of > forecastStarts) forecastStarts = r.as_of;
    if (!computedAt || r.computed_at > computedAt) computedAt = r.computed_at;
  }
  return { forecastStarts, computedAt, lgas: [...covered].map((id) => byPlace.get(id)!) };
}

export async function GET() {
  await connection();
  try {
    let body: Body;
    if (cached && Date.now() - cached.at < TTL_MS) {
      body = cached.body;
    } else {
      if (!building) {
        const promise = build();
        building = promise;
        promise
          .then((b) => {
            cached = { at: Date.now(), body: b };
          })
          .catch(() => {})
          .finally(() => {
            if (building === promise) building = null;
          });
      }
      body = await building;
    }
    return Response.json(body, { headers: { "Cache-Control": "public, max-age=600, s-maxage=900, stale-while-revalidate=1800" } });
  } catch (e) {
    console.error("[hazards] read failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Hazard levels are not available." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
