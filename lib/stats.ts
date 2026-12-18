// Aggregate numbers for the landing page and the public impact view. Counts only: no names, places or IDs of farmers.
// Server side only (service key). Each number is read with a PostgREST count, so no rows are downloaded.
//
// What the numbers mean (the page must say the same, not more):
//   farms          farm rows, all channels. One person can have several, so this is farms, not people.
//                  Demo rows (scripts/seed-demo-farmers.ts) count only where SHOW_DEMO_DATA=true.
//   plantings      crops registered on those farms.
//   alertsSent     rows in alerts_sent: warnings actually sent. Stays 0 until the alert job is switched on.
//   lgasCovered    LGAs with a hazard reading from the newest forecast day, out of lgasTotal in the gazetteer.
//   hazardsUpdated the newest time the hazard job wrote a reading (ISO), or null if it never has.

import type { SupabaseConfig } from "./supabase-store";

export type Stats = {
  farms: number;
  plantings: number;
  alertsSent: number;
  lgasCovered: number;
  lgasTotal: number;
  hazardsUpdated: string | null;
};

export function createStatsReader(config: SupabaseConfig): () => Promise<Stats> {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  async function get(path: string, extra: Record<string, string> = {}): Promise<Response> {
    const res = await doFetch(`${base}/${path}`, {
      headers: { ...auth, Accept: "application/json", ...extra },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Supabase GET ${path.split("?")[0]} failed (${res.status})`);
    return res;
  }

  // The total from "Content-Range: 0-0/123" (or "*/0" when empty).
  async function count(path: string): Promise<number> {
    const select = path.includes("select=") ? "" : "select=*&";
    const res = await get(`${path}${path.includes("?") ? "&" : "?"}${select}limit=1`, { Prefer: "count=exact" });
    const total = Number(res.headers.get("content-range")?.split("/")[1]);
    if (!Number.isFinite(total)) throw new Error(`No count for ${path.split("?")[0]}`);
    return total;
  }

  return async function readStats(): Promise<Stats> {
    const newest = (await (await get("hazard_snapshots?select=as_of,computed_at&order=as_of.desc,computed_at.desc&limit=1")).json()) as {
      as_of: string;
      computed_at: string;
    }[];

    const demo = process.env.SHOW_DEMO_DATA === "true";
    const [farms, plantings, alertsSent, lgasTotal, lgasCovered] = await Promise.all([
      count(demo ? "farmers" : "farmers?channel=neq.demo"),
      // A planting has no channel of its own, so it is filtered through its farm.
      count(demo ? "plantings" : "plantings?select=id,farmers!inner(channel)&farmers.channel=neq.demo"),
      count("alerts_sent"),
      count("places?kind=eq.lga"),
      // One heat row per LGA per forecast day, so the heat rows of the newest day are the LGAs covered.
      newest[0] ? count(`hazard_snapshots?kind=eq.heat&as_of=eq.${encodeURIComponent(newest[0].as_of)}`) : Promise.resolve(0),
    ]);

    return { farms, plantings, alertsSent, lgasCovered, lgasTotal, hazardsUpdated: newest[0]?.computed_at ?? null };
  };
}
