// The hazard snapshot job: grade every LGA centre's 7-day forecast (lib/hazards/) and store the result in the
// `hazard_snapshots` table (supabase/schema.sql). Run about every 6 hours by app/api/cron/hazards/route.ts.
//
// Rules the job keeps:
//   - A place Open-Meteo could not answer for, or whose forecast has no usable temperatures, gets NO row. Missing data
//     is never stored as "none". The older snapshot stays, and its computed_at says how old it is.
//   - A batch that fails (network, bad answer) is counted and skipped. The other batches are still written.
//   - Running twice in a day replaces the rows (key: place, kind, forecast start day), so it never piles up duplicates.
//
// Plain fetch to PostgREST like lib/places-supabase.ts. Server-side only: it uses the service key.

import { assessHazards, HAZARD_KINDS, type HazardKind, type HazardLevel } from "./hazards";
import { getDailyForPoints, type DailyForecast } from "./weather";
import type { SupabaseConfig } from "./supabase-store";

export type HazardPlace = { id: string; lat: number; lon: number };

export type SnapshotRow = {
  place_id: string;
  kind: HazardKind;
  as_of: string; // YYYY-MM-DD, the first day of the forecast
  level: HazardLevel;
  value: number;
  unit: "°C" | "mm" | "days";
  dates: string[];
  note: string;
  computed_at: string; // ISO time
};

export interface HazardStore {
  listPlaces(): Promise<HazardPlace[]>; // the LGA centres to cover
  saveSnapshots(rows: SnapshotRow[]): Promise<void>; // upsert by (place_id, kind, as_of)
}

export type SnapshotSummary = {
  places: number; // LGAs asked about
  written: number; // rows saved (3 per place that had data)
  noData: number; // places with no usable forecast, so no rows
  failedBatches: number; // batches that errored; their places keep their older snapshot
  errors: string[]; // the first few messages, for the log
};

export type SnapshotDeps = {
  store: HazardStore;
  fetchDaily?: (points: { lat: number; lon: number }[]) => Promise<(DailyForecast[] | null)[]>;
  batchSize?: number; // points per Open-Meteo request (default 50)
  pauseMs?: number; // wait between requests, to be polite to the free API (default 300)
  now?: () => Date;
};

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export function rowsForPlace(placeId: string, days: DailyForecast[], computedAt: Date): SnapshotRow[] {
  const assessment = assessHazards(days);
  if (!assessment) return [];
  return HAZARD_KINDS.map((kind) => {
    const r = assessment[kind];
    return {
      place_id: placeId,
      kind,
      as_of: days[0].date,
      level: r.level,
      value: r.value,
      unit: r.unit,
      dates: r.dates,
      note: r.note,
      computed_at: computedAt.toISOString(),
    };
  });
}

export async function runHazardSnapshot(deps: SnapshotDeps): Promise<SnapshotSummary> {
  const fetchDaily = deps.fetchDaily ?? getDailyForPoints;
  const batchSize = Math.max(1, deps.batchSize ?? 50);
  const pauseMs = deps.pauseMs ?? 300;
  const now = deps.now ?? (() => new Date());

  const places = await deps.store.listPlaces();
  const summary: SnapshotSummary = { places: places.length, written: 0, noData: 0, failedBatches: 0, errors: [] };

  for (let i = 0; i < places.length; i += batchSize) {
    const batch = places.slice(i, i + batchSize);
    try {
      const forecasts = await fetchDaily(batch.map((p) => ({ lat: p.lat, lon: p.lon })));
      if (forecasts.length !== batch.length) throw new Error(`Got ${forecasts.length} forecasts for ${batch.length} places.`);
      const computedAt = now();
      const rows: SnapshotRow[] = [];
      batch.forEach((place, j) => {
        const days = forecasts[j];
        const placeRows = days ? rowsForPlace(place.id, days, computedAt) : [];
        if (placeRows.length === 0) summary.noData++;
        rows.push(...placeRows);
      });
      if (rows.length > 0) await deps.store.saveSnapshots(rows);
      summary.written += rows.length;
    } catch (err) {
      summary.failedBatches++;
      if (summary.errors.length < 5) summary.errors.push(err instanceof Error ? err.message : String(err));
    }
    if (i + batchSize < places.length) await wait(pauseMs);
  }
  return summary;
}

// ---- stores ----

export function createMemoryHazardStore(places: HazardPlace[] = []): HazardStore & { rows: Map<string, SnapshotRow> } {
  const rows = new Map<string, SnapshotRow>();
  return {
    rows,
    async listPlaces() {
      return places;
    },
    async saveSnapshots(batch) {
      for (const r of batch) rows.set(`${r.place_id}|${r.kind}|${r.as_of}`, r);
    },
  };
}

// One PostgREST caller for the stores below: the same headers, timeout and error text everywhere.
export function makeRequest(config: SupabaseConfig) {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;
  const authHeaders: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  return async function request<T>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { ...authHeaders, Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await doFetch(`${base}/${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]} failed (${res.status}): ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : null) as T;
  };
}

export function createSupabaseHazardStore(config: SupabaseConfig): HazardStore {
  const request = makeRequest(config);

  return {
    // All LGAs, read a page at a time (PostgREST returns at most 1000 rows per request by default).
    async listPlaces() {
      const out: HazardPlace[] = [];
      const page = 500;
      for (let offset = 0; ; offset += page) {
        const rows = await request<HazardPlace[]>(`places?select=id,lat,lon&kind=eq.lga&order=id&limit=${page}&offset=${offset}`);
        out.push(...rows);
        if (rows.length < page) return out;
      }
    },
    async saveSnapshots(rows) {
      for (let i = 0; i < rows.length; i += 300) {
        await request("hazard_snapshots?on_conflict=place_id,kind,as_of", {
          method: "POST",
          body: rows.slice(i, i + 300),
          prefer: "resolution=merge-duplicates,return=minimal",
        });
      }
    },
  };
}

// The Supabase store when SUPABASE_URL and SUPABASE_SERVICE_KEY are set. No in-memory fallback: a job that saves
// nothing would look like it worked.
export function hazardStoreFromEnv(env: Record<string, string | undefined> = process.env): HazardStore {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set to store hazard snapshots.");
  return createSupabaseHazardStore({ url, key });
}

// ---- reading (the hazard tools, and later the public map) ----

export type LgaCentre = { id: string; name: string; state: string | null; lat: number; lon: number };

export interface HazardReader {
  listLgas(): Promise<LgaCentre[]>; // every LGA centre in the gazetteer
  // The newest snapshot row for each of these places and hazard kind, ignoring rows whose forecast started before
  // `sinceDay` (YYYY-MM-DD). A place with nothing recent simply has no rows: the caller says "no data", never "no risk".
  latest(placeIds: string[], sinceDay: string): Promise<SnapshotRow[]>;
  // Every row of the newest forecast day, for the public map (about 3 rows per LGA). Empty when the job has never run.
  latestAll(): Promise<SnapshotRow[]>;
}

// One row per (place, kind): the one with the latest forecast start day, and the latest computed_at on a tie.
export function newestRows(rows: SnapshotRow[]): SnapshotRow[] {
  const best = new Map<string, SnapshotRow>();
  for (const r of rows) {
    const key = `${r.place_id}|${r.kind}`;
    const have = best.get(key);
    if (!have || r.as_of > have.as_of || (r.as_of === have.as_of && r.computed_at > have.computed_at)) best.set(key, r);
  }
  return [...best.values()];
}

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The LGA whose centre is closest to a point. LGA centres are a rough stand-in for "which LGA is this in": a point near a
// border can be closer to the neighbour's centre, so callers show the LGA's name and the distance and never claim more.
export function nearestLga(lgas: LgaCentre[], lat: number, lon: number): { lga: LgaCentre; km: number } | null {
  let best: { lga: LgaCentre; km: number } | null = null;
  for (const lga of lgas) {
    const km = distanceKm(lat, lon, lga.lat, lga.lon);
    if (!best || km < best.km) best = { lga, km };
  }
  return best;
}

const LGA_LIST_TTL_MS = 6 * 3_600_000; // LGA centres change only when the seed script is run again

export function createSupabaseHazardReader(config: SupabaseConfig): HazardReader {
  const request = makeRequest(config);
  let lgaCache: { at: number; lgas: LgaCentre[] } | null = null;

  return {
    async listLgas() {
      if (lgaCache && Date.now() - lgaCache.at < LGA_LIST_TTL_MS) return lgaCache.lgas;
      const out: LgaCentre[] = [];
      const page = 500;
      for (let offset = 0; ; offset += page) {
        const rows = await request<LgaCentre[]>(`places?select=id,name,state,lat,lon&kind=eq.lga&order=id&limit=${page}&offset=${offset}`);
        out.push(...rows);
        if (rows.length < page) break;
      }
      lgaCache = { at: Date.now(), lgas: out };
      return out;
    },
    async latest(placeIds, sinceDay) {
      const out: SnapshotRow[] = [];
      // 50 places x 3 kinds x a few days stays well under PostgREST's 1000-row default, and keeps the address short.
      for (let i = 0; i < placeIds.length; i += 50) {
        const ids = placeIds.slice(i, i + 50).map(encodeURIComponent).join(",");
        const rows = await request<SnapshotRow[]>(
          `hazard_snapshots?select=*&place_id=in.(${ids})&as_of=gte.${encodeURIComponent(sinceDay)}&order=as_of.desc&limit=1000`,
        );
        out.push(...newestRows(rows));
      }
      return out;
    },
    async latestAll() {
      const newest = await request<{ as_of: string }[]>("hazard_snapshots?select=as_of&order=as_of.desc&limit=1");
      if (!newest[0]) return [];
      const out: SnapshotRow[] = [];
      const page = 1000;
      for (let offset = 0; ; offset += page) {
        const rows = await request<SnapshotRow[]>(
          `hazard_snapshots?select=*&as_of=eq.${encodeURIComponent(newest[0].as_of)}&order=place_id,kind&limit=${page}&offset=${offset}`,
        );
        out.push(...rows);
        if (rows.length < page) return out;
      }
    },
  };
}

export function hazardReaderFromEnv(env: Record<string, string | undefined> = process.env): HazardReader {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set to read hazard snapshots.");
  return createSupabaseHazardReader({ url, key });
}
