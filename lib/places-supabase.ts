// The gazetteer and the geocode cache in Supabase (tables `places` and `geocode_cache`, function `search_places`, all in
// supabase/schema.sql). Plain fetch to PostgREST like lib/supabase-store.ts, so no extra dependency.
// Server-side only: it uses the secret/service key, which bypasses row level security. Never import it in browser code.

import type { GeocodeCache, PlaceStore } from "./locations";
import type { GeocodeHit } from "./geocode";
import type { PlaceKind, PlaceRecord } from "./gazetteer";
import type { Zone } from "./zones";

type PlaceRow = {
  id: string;
  kind: PlaceKind;
  name: string;
  state: string | null;
  lga: string | null;
  lat: number;
  lon: number;
  zone: Zone | null;
  source: string;
};

type CacheRow = { key: string; hits: GeocodeHit[]; fetched_at: string };

const toRecord = (r: PlaceRow): PlaceRecord => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  state: r.state,
  lga: r.lga,
  lat: r.lat,
  lon: r.lon,
  zone: r.zone,
  source: r.source,
});

const COLUMNS = "id,kind,name,state,lga,lat,lon,zone,source";

export type SupabaseConfig = { url: string; key: string; fetch?: typeof fetch };

export function createSupabasePlaceBackend(config: SupabaseConfig): { places: PlaceStore; cache: GeocodeCache } {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;
  const authHeaders: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  async function request<T>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { ...authHeaders, Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await doFetch(`${base}/${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]} failed (${res.status}): ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  const places: PlaceStore = {
    // search_places is a SQL function (pg_trgm) that returns the closest names; the caller scores them again in code.
    async search(foldedQuery, limit) {
      const rows = await request<PlaceRow[]>("rpc/search_places", { method: "POST", body: { q: foldedQuery, lim: limit } });
      return rows.map(toRecord);
    },
    async get(id) {
      const rows = await request<PlaceRow[]>(`places?select=${COLUMNS}&id=eq.${encodeURIComponent(id)}&limit=1`);
      return rows[0] ? toRecord(rows[0]) : null;
    },
  };

  const cache: GeocodeCache = {
    async get(cacheKey) {
      const rows = await request<CacheRow[]>(`geocode_cache?select=key,hits,fetched_at&key=eq.${encodeURIComponent(cacheKey)}&limit=1`);
      const row = rows[0];
      return row ? { hits: row.hits, fetchedAt: Date.parse(row.fetched_at) } : null;
    },
    async set(cacheKey, hits, fetchedAt) {
      await request("geocode_cache?on_conflict=key", {
        method: "POST",
        body: { key: cacheKey, hits, fetched_at: new Date(fetchedAt).toISOString() },
        prefer: "resolution=merge-duplicates,return=minimal",
      });
    },
  };

  return { places, cache };
}
