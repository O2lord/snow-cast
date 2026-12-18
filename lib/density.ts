// Farmers per LGA. Server side only (service key). Counts never include a point or a name.
// listFarmPoints is the one exception, for the admin page only.
// A farm belongs to the LGA whose centre is nearest, which is approximate near borders.
// The public only ever gets a band, and nothing at all below MIN_PUBLIC people, so one farm cannot be picked out.

import { hazardReaderFromEnv, makeRequest, nearestLga, type LgaCentre } from "./hazard-snapshots";

export const MIN_PUBLIC = 5;
export type Band = "5-9" | "10-49" | "50+";

export function bandFor(people: number): Band | null {
  if (people < MIN_PUBLIC) return null;
  return people < 10 ? "5-9" : people < 50 ? "10-49" : "50+";
}

export type LgaCount = { lga: LgaCentre; people: number; farms: number };

type FarmRow = { external_id: string; lat: number; lon: number };

const TTL_MS = 15 * 60_000;
let cached: { at: number; counts: LgaCount[] } | null = null;

// ADMIN ONLY: where each farm is, with nothing that says whose it is. Check the viewer before calling.
export async function listFarmPoints(): Promise<{ lat: number; lon: number }[]> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("Supabase is not configured.");
  const request = makeRequest({ url, key });
  const demo = process.env.SHOW_DEMO_DATA === "true" ? "" : "&channel=neq.demo";
  const all: { lat: number; lon: number }[] = [];
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    const rows = await request<{ lat: number; lon: number }[]>(`farmers?select=lat,lon${demo}&order=id&limit=${page}&offset=${offset}`);
    all.push(...rows);
    if (rows.length < page) return all;
  }
}

export async function countByLga(): Promise<LgaCount[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.counts;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("Supabase is not configured.");

  const request = makeRequest({ url, key });
  const lgas = await hazardReaderFromEnv().listLgas();
  const by = new Map<string, { lga: LgaCentre; owners: Set<string>; farms: number }>();
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    const rows = await request<FarmRow[]>(`farmers?select=external_id,lat,lon${process.env.SHOW_DEMO_DATA === "true" ? "" : "&channel=neq.demo"}&order=external_id,lat,lon&limit=${page}&offset=${offset}`);
    for (const r of rows) {
      const near = nearestLga(lgas, r.lat, r.lon);
      if (!near) continue;
      const e = by.get(near.lga.id) ?? { lga: near.lga, owners: new Set<string>(), farms: 0 };
      e.owners.add(r.external_id);
      e.farms++;
      by.set(near.lga.id, e);
    }
    if (rows.length < page) break;
  }
  const counts = [...by.values()].map((e) => ({ lga: e.lga, people: e.owners.size, farms: e.farms }));
  cached = { at: Date.now(), counts };
  return counts;
}
