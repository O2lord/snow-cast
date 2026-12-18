// FarmerStore backed by Supabase (tables in supabase/schema.sql).
//
// Talks to Supabase's REST API (PostgREST) with plain fetch, so no extra dependency.
// Server-side only: it uses the secret/service key, which bypasses row level security.
// Never import this from browser code.

import type { Channel, Farmer, FarmerStore, Planting } from "./farmers";
import { createMemoryStore, FarmNameClashError, pickFarm } from "./farmers";
import type { Zone } from "./zones";

type FarmerRow = {
  id: string;
  channel: Channel;
  external_id: string;
  name: string | null;
  lat: number;
  lon: number;
  zone: Zone;
  created_at: string;
  updated_at?: string; // missing only before the farms migration in supabase/schema.sql has been run
  // Missing only before the Phase 2 migration in supabase/schema.sql has been run.
  place_id?: string | null;
  geocode_source?: Farmer["geocodeSource"];
  geocode_confidence?: number | null;
};

type PlantingRow = {
  id: string;
  farmer_id: string;
  crop: string;
  planted_on: string;
  irrigated: boolean;
  created_at: string;
};

const toFarmer = (r: FarmerRow): Farmer => ({
  id: r.id,
  channel: r.channel,
  externalId: r.external_id,
  name: r.name,
  lat: r.lat,
  lon: r.lon,
  zone: r.zone,
  createdAt: r.created_at,
  updatedAt: r.updated_at ?? r.created_at,
  ...(r.geocode_source !== undefined
    ? { placeId: r.place_id ?? null, geocodeSource: r.geocode_source, geocodeConfidence: r.geocode_confidence ?? null }
    : {}),
});

const fromFarmer = (f: Farmer): FarmerRow => ({
  id: f.id,
  channel: f.channel,
  external_id: f.externalId,
  name: f.name,
  lat: f.lat,
  lon: f.lon,
  zone: f.zone,
  created_at: f.createdAt,
  updated_at: f.updatedAt,
  // Sent only when the farm carries them, so saving works on a database that has not been migrated yet.
  ...(f.geocodeSource !== undefined
    ? { place_id: f.placeId ?? null, geocode_source: f.geocodeSource, geocode_confidence: f.geocodeConfidence ?? null }
    : {}),
});

const toPlanting = (r: PlantingRow): Planting => ({
  id: r.id,
  farmerId: r.farmer_id,
  crop: r.crop,
  plantedOn: r.planted_on,
  irrigated: r.irrigated,
  createdAt: r.created_at,
});

const fromPlanting = (p: Planting): PlantingRow => ({
  id: p.id,
  farmer_id: p.farmerId,
  crop: p.crop,
  planted_on: p.plantedOn,
  irrigated: p.irrigated,
  created_at: p.createdAt,
});

export type SupabaseConfig = {
  url: string; // https://xxxx.supabase.co (no /rest/v1)
  key: string; // sb_secret_... or legacy service_role JWT
  fetch?: typeof fetch;
};

export function createSupabaseStore(config: SupabaseConfig): FarmerStore {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;

  // New-style keys (sb_secret_...) go only in the apikey header. Legacy JWT keys also need
  // the Authorization header.
  const authHeaders: Record<string, string> = key.startsWith("sb_")
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };

  async function request<T>(
    path: string,
    init: { method?: string; body?: unknown; prefer?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { ...authHeaders, Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.prefer) headers.Prefer = init.prefer;

    const res = await doFetch(`${base}/${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      // Not a UserError: storage failures are bugs or outages, not farmer mistakes.
      throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]} failed (${res.status}): ${text.slice(0, 300)}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  const enc = encodeURIComponent;

  // Every farm a person has, the default (most recently updated) first. A person has at most
  // MAX_FARMS_PER_USER of them, so one request is enough and names are matched in code, not in SQL
  // (so "%" and "_" in a name can never act as wildcards).
  async function listFarmers(channel: Channel, externalId: string): Promise<Farmer[]> {
    const rows = await request<FarmerRow[]>(
      `farmers?channel=eq.${enc(channel)}&external_id=eq.${enc(externalId)}&order=updated_at.desc,created_at.desc`,
    );
    return rows.map(toFarmer);
  }

  return {
    async saveFarmer(farmer) {
      const rows = await request<FarmerRow[]>("farmers?on_conflict=id", {
        method: "POST",
        body: fromFarmer(farmer),
        prefer: "resolution=merge-duplicates,return=representation",
      });
      return toFarmer(rows[0]);
    },
    async getFarmer(id) {
      const rows = await request<FarmerRow[]>(`farmers?id=eq.${enc(id)}&limit=1`);
      return rows[0] ? toFarmer(rows[0]) : null;
    },
    listFarmers,
    async findFarmer(channel, externalId, name) {
      return pickFarm(await listFarmers(channel, externalId), name);
    },
    async insertPlanting(planting) {
      const rows = await request<PlantingRow[]>("plantings", {
        method: "POST",
        body: fromPlanting(planting),
        prefer: "return=representation",
      });
      return toPlanting(rows[0]);
    },
    async listPlantings(farmerId) {
      const rows = await request<PlantingRow[]>(
        `plantings?farmer_id=eq.${enc(farmerId)}&order=planted_on.asc`,
      );
      return rows.map(toPlanting);
    },
    async updatePlanting(planting) {
      const rows = await request<PlantingRow[]>(`plantings?id=eq.${enc(planting.id)}`, {
        method: "PATCH",
        body: { farmer_id: planting.farmerId, crop: planting.crop, planted_on: planting.plantedOn, irrigated: planting.irrigated },
        prefer: "return=representation",
      });
      if (!rows[0]) throw new Error(`Planting ${planting.id} does not exist.`);
      return toPlanting(rows[0]);
    },
    async deletePlanting(id) {
      const rows = await request<PlantingRow[]>(`plantings?id=eq.${enc(id)}`, {
        method: "DELETE",
        prefer: "return=representation",
      });
      return rows.length > 0;
    },
    // The plantings and alerts of the farm go with it: the tables cascade (see supabase/schema.sql).
    async deleteFarmer(id) {
      const rows = await request<FarmerRow[]>(`farmers?id=eq.${enc(id)}`, {
        method: "DELETE",
        prefer: "return=representation",
      });
      return rows.length > 0;
    },
    // One UPDATE, so either every farm moves or none does. The unique (owner, name) index refuses a clash (23505).
    async reassignFarmers(from, to) {
      try {
        const rows = await request<FarmerRow[]>(
          `farmers?select=id&channel=eq.${enc(from.channel)}&external_id=eq.${enc(from.externalId)}`,
          { method: "PATCH", body: { channel: to.channel, external_id: to.externalId }, prefer: "return=representation" },
        );
        return rows.length;
      } catch (e) {
        if (e instanceof Error && e.message.includes("23505")) throw new FarmNameClashError();
        throw e;
      }
    },
  };
}

// Supabase if SUPABASE_URL and SUPABASE_SERVICE_KEY are set, otherwise the in-memory store.
// The bot and the MCP route should call this instead of picking a store themselves.
export function createStoreFromEnv(env: Record<string, string | undefined> = process.env): {
  store: FarmerStore;
  kind: "supabase" | "memory";
} {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  if (url && key) return { store: createSupabaseStore({ url, key }), kind: "supabase" };
  return { store: createMemoryStore(), kind: "memory" };
}
