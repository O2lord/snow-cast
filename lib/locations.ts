// Turning "Kuje", "kuje, FCT" or a misspelled village into a place with coordinates, a zone, and an honest verdict
// on how sure we are. Pure logic over three injected pieces, so it runs with no network in tests:
//   1. the built-in towns (lib/places.ts), always there
//   2. the gazetteer: states, LGAs and wards in the Supabase `places` table (see supabase/schema.sql), when set up
//   3. the online geocoder (lib/geocode.ts) for anything else, with answers cached
//
// The verdict is what makes the confirm step possible:
//   "exact"   one place matches the typed name exactly (and the state, if one was typed). Safe to use.
//   "confirm" close matches only, or several places share the name. Ask the person which one.
//   "none"    nothing close in Nigeria.
// Used by the tools (lib/tools.ts), the Discord bot and, through them, the website and the MCP connector.

import { foldName, MIN_SCORE, kindRank, rankRecords, scoreName, stateMatches, foldState, type PlaceKind, type PlaceRecord } from "./gazetteer";
import { shortState } from "./state-name";
import { geocodeById, geocodeOnline, type GeocodeHit } from "./geocode";
import { builtinRecords, listPlaceNames } from "./places";
import { createSupabasePlaceBackend } from "./places-supabase";
import { isInNigeria, getZone, type Zone } from "./zones";

export type GeocodeSource = "builtin" | "gazetteer" | "open-meteo" | "coordinates";

export type Candidate = {
  placeId: string; // pass this back as place_id once the person has confirmed it
  name: string;
  state: string | null;
  lga: string | null;
  kind: PlaceKind | "online";
  label: string; // "Kuje, FCT"
  lat: number;
  lon: number;
  zone: Zone;
  source: Exclude<GeocodeSource, "coordinates">;
  confidence: number; // 0 to 1: how sure we are this is the place meant (1 is an exact name, or a place the person picked)
};

export type LocationResult = {
  status: "exact" | "confirm" | "none";
  candidates: Candidate[]; // best first, at most 5. For "exact" the first one is the answer.
  lookupFailed?: boolean; // the online geocoder could not be reached, so a village may exist that we could not see
};

// The gazetteer table. `search` gets an already folded name.
export interface PlaceStore {
  search(foldedQuery: string, limit: number): Promise<PlaceRecord[]>;
  get(id: string): Promise<PlaceRecord | null>;
}

// Remembers what the online geocoder said, so the same village is looked up once, not on every message.
export interface GeocodeCache {
  get(key: string): Promise<{ hits: GeocodeHit[]; fetchedAt: number } | null>;
  set(key: string, hits: GeocodeHit[], fetchedAt: number): Promise<void>;
}

export interface LocationResolver {
  resolve(query: string): Promise<LocationResult>;
  byId(placeId: string): Promise<Candidate | null>;
}

export type LocationDeps = {
  places?: PlaceStore;
  cache?: GeocodeCache;
  geocode?: (query: string) => Promise<GeocodeHit[]>; // leave out for no online fallback
  geocodeById?: (placeId: string) => Promise<GeocodeHit | null>;
  now?: () => number; // epoch milliseconds
  log?: (message: string) => void;
};

const DAY = 86_400_000;
const HIT_TTL = 30 * DAY; // a place that was found
const MISS_TTL = DAY; // nothing found: try again tomorrow
const STRONG = 0.85; // a local match this close means the online geocoder is not needed
const MAX_CANDIDATES = 5;
const MAX_QUERY = 100;

const SOURCE_ORDER: Record<Candidate["source"], number> = { builtin: 0, gazetteer: 1, "open-meteo": 2 };

function safeZone(lat: number, lon: number): Zone | null {
  if (!isInNigeria(lat, lon)) return null;
  try {
    return getZone(lat, lon);
  } catch {
    return null;
  }
}

function labelOf(name: string, state: string | null, kind: Candidate["kind"]): string {
  if (kind === "state") return `${name} (state)`;
  // "Kano" and not "Kano, Kano" when the town shares its state's name.
  if (!state || foldName(state) === foldName(name)) return name;
  return `${name}, ${shortState(state)}`;
}

function fromRecord(r: PlaceRecord, score: number): Candidate | null {
  const zone = r.zone ?? safeZone(r.lat, r.lon);
  if (!zone) return null;
  return {
    placeId: r.id,
    name: r.name,
    state: r.kind === "state" ? r.name : r.state,
    lga: r.lga,
    kind: r.kind,
    label: labelOf(r.name, r.state, r.kind),
    lat: r.lat,
    lon: r.lon,
    zone,
    source: r.source === "builtin" ? "builtin" : "gazetteer",
    confidence: score,
  };
}

function fromHit(h: GeocodeHit, score: number): Candidate | null {
  const zone = safeZone(h.lat, h.lon);
  if (!zone) return null;
  return {
    placeId: h.id,
    name: h.name,
    state: h.state,
    lga: h.lga,
    kind: "online",
    label: labelOf(h.name, h.state, "online"),
    lat: h.lat,
    lon: h.lon,
    zone,
    source: "open-meteo",
    confidence: Math.min(score, 0.9), // a worldwide gazetteer is trusted a little less than our own
  };
}

type Entry = { c: Candidate; score: number };

export function createLocationResolver(deps: LocationDeps = {}): LocationResolver {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.error(`[locations] ${m}`));
  const builtin = builtinRecords();
  const inFlight = new Map<string, Promise<GeocodeHit[]>>();

  async function localSearch(folded: string): Promise<Entry[]> {
    let fromStore: PlaceRecord[] = [];
    if (deps.places) {
      try {
        fromStore = await deps.places.search(folded, 10);
      } catch (e) {
        // For example the `places` table has not been created yet. The built-in towns and the geocoder still work.
        log(`gazetteer search failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }
    const entries: Entry[] = [];
    for (const s of rankRecords([...builtin, ...fromStore], folded, 10)) {
      const c = fromRecord(s.record, s.score);
      if (c) entries.push({ c, score: s.score });
    }
    return entries;
  }

  // The geocoder's answer for a name, from the cache when it is fresh. Throws if the geocoder fails.
  async function onlineSearch(folded: string): Promise<GeocodeHit[]> {
    const key = `q:${folded}`;
    if (deps.cache) {
      try {
        const hit = await deps.cache.get(key);
        if (hit && now() - hit.fetchedAt < (hit.hits.length > 0 ? HIT_TTL : MISS_TTL)) return hit.hits;
      } catch (e) {
        log(`geocode cache read failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }
    const pending = inFlight.get(key);
    if (pending) return pending;

    const job = (async () => {
      const hits = await deps.geocode!(folded);
      if (deps.cache) {
        try {
          await deps.cache.set(key, hits, now());
        } catch (e) {
          log(`geocode cache write failed: ${e instanceof Error ? e.message : "unknown error"}`);
        }
      }
      return hits;
    })();
    inFlight.set(key, job);
    try {
      return await job;
    } finally {
      inFlight.delete(key);
    }
  }

  async function resolve(query: string): Promise<LocationResult> {
    const raw = query.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, MAX_QUERY);
    const comma = raw.indexOf(",");
    const namePart = comma === -1 ? raw : raw.slice(0, comma);
    const qualifier = comma === -1 ? "" : raw.slice(comma + 1).trim(); // "FCT" in "Kuje, FCT"
    const folded = foldName(namePart);
    if (folded.length < 2) return { status: "none", candidates: [] };

    let entries = await localSearch(folded);
    let qualifierMatched = false;
    if (qualifier) {
      const matched = entries.filter((e) => stateMatches(qualifier, e.c.state));
      qualifierMatched = matched.length > 0;
      if (qualifierMatched) entries = matched;
    }

    // The online geocoder only when our own list has nothing close (for the state that was typed, if one was).
    const strong = entries.some((e) => e.score >= STRONG) && (!qualifier || qualifierMatched);
    let lookupFailed = false;
    if (!strong && deps.geocode) {
      try {
        const hits = await onlineSearch(folded);
        const online: Entry[] = [];
        for (const h of hits) {
          const score = scoreName(folded, h.name);
          if (score < MIN_SCORE) continue;
          const c = fromHit(h, score);
          if (c) online.push({ c, score });
        }
        let used = online;
        if (qualifier) {
          const matched = online.filter((e) => stateMatches(qualifier, e.c.state));
          if (matched.length > 0) {
            used = matched;
            qualifierMatched = true;
            entries = entries.filter((e) => stateMatches(qualifier, e.c.state));
          }
        }
        entries = [...entries, ...used];
      } catch (e) {
        lookupFailed = true;
        log(`geocoder failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }

    // One row per name and state, our own list ahead of the geocoder's.
    const best = new Map<string, Entry>();
    for (const e of entries) {
      const key = `${foldName(e.c.name)}|${foldState(e.c.state ?? "")}`;
      const seen = best.get(key);
      if (!seen || SOURCE_ORDER[e.c.source] < SOURCE_ORDER[seen.c.source]) best.set(key, e);
    }
    const list = [...best.values()]
      .sort(
        (a, b) =>
          b.score - a.score ||
          SOURCE_ORDER[a.c.source] - SOURCE_ORDER[b.c.source] ||
          (a.c.kind === "online" || b.c.kind === "online" ? 0 : kindRank(a.c.kind as PlaceKind) - kindRank(b.c.kind as PlaceKind)),
      )
      .slice(0, MAX_CANDIDATES);

    const result: LocationResult = { status: "none", candidates: list.map((e) => e.c) };
    if (lookupFailed) result.lookupFailed = true;
    if (list.length === 0) return result;

    const exact = list.filter((e) => e.score === 1);
    result.status = exact.length === 1 && list[0].score === 1 && (!qualifier || qualifierMatched) ? "exact" : "confirm";
    // One clear match: show only that one, so a farmer is not tempted by look-alikes ("Awka North" for "Aba North").
    // The longer list stays for "confirm", where we really are not sure.
    if (result.status === "exact") result.candidates = [list[0].c];
    return result;
  }

  async function byId(placeId: string): Promise<Candidate | null> {
    const id = placeId.trim();
    if (id.startsWith("builtin:")) {
      const r = builtin.find((b) => b.id === id);
      return r ? fromRecord(r, 1) : null;
    }
    if (id.startsWith("om:")) {
      if (!deps.geocodeById) return null;
      const key = `id:${id}`;
      let hit: GeocodeHit | null = null;
      try {
        const cached = await deps.cache?.get(key);
        if (cached && now() - cached.fetchedAt < HIT_TTL && cached.hits[0]) hit = cached.hits[0];
      } catch {
        // a cache problem only means one more lookup
      }
      if (!hit) {
        hit = await deps.geocodeById(id);
        if (hit) {
          try {
            await deps.cache?.set(key, [hit], now());
          } catch {
            // not worth failing the request over
          }
        }
      }
      return hit ? fromHit(hit, 1) : null;
    }
    if (!/^[0-9a-f-]{36}$/i.test(id) || !deps.places) return null;
    const r = await deps.places.get(id);
    return r ? fromRecord(r, 1) : null;
  }

  return { resolve, byId };
}

// No database and no network: just the built-in towns. What the tools use when nobody passes a resolver.
export function createBuiltinResolver(): LocationResolver {
  return createLocationResolver({});
}

export function createMemoryPlaceStore(records: PlaceRecord[]): PlaceStore {
  return {
    async search(foldedQuery, limit) {
      return rankRecords(records, foldedQuery, limit).map((s) => s.record);
    },
    async get(id) {
      return records.find((r) => r.id === id) ?? null;
    },
  };
}

export function createMemoryGeocodeCache(): GeocodeCache {
  const map = new Map<string, { hits: GeocodeHit[]; fetchedAt: number }>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(key, hits, fetchedAt) {
      map.set(key, { hits, fetchedAt });
    },
  };
}

// Everything on: the gazetteer and the cache in Supabase when SUPABASE_URL and SUPABASE_SERVICE_KEY are set, and the
// online geocoder unless SOWCAST_GEOCODER=off. Without Supabase the cache lives in memory.
export function createLocationResolverFromEnv(env: Record<string, string | undefined> = process.env): LocationResolver {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  const backend = url && key ? createSupabasePlaceBackend({ url, key }) : null;
  const online = env.SOWCAST_GEOCODER !== "off";
  return createLocationResolver({
    places: backend?.places,
    cache: backend?.cache ?? createMemoryGeocodeCache(),
    geocode: online ? (q) => geocodeOnline(q) : undefined,
    geocodeById: online ? (id) => geocodeById(id) : undefined,
  });
}

// The words for an answer that is not "exact", for whoever has to ask the person (a tool error, a Discord reply).
// `ids` adds each candidate's place_id, for callers that can pass it back.
export function explainResolution(query: string, result: LocationResult, opts: { ids?: boolean } = {}): string {
  if (result.status === "confirm") {
    const options = result.candidates
      .map((c) => (opts.ids ? `${c.label} [${c.zone}] (place_id: ${c.placeId})` : c.label))
      .join("; ");
    return opts.ids
      ? `I am not sure which place "${query}" is. Did you mean: ${options}? Ask the user which one is right, then call again with that place_id (or write the place with its state, like "${result.candidates[0].label}", or give lat and lon).`
      : `I am not sure which place "${query}" is. Did you mean: ${options}? Say it again with the state, like "${result.candidates[0].label}", or give lat and lon.`;
  }
  const known = `Known places: ${listPlaceNames().join(", ")}.`;
  if (result.lookupFailed) {
    return `I do not know the place "${query}", and I could not reach the place lookup just now to search further. ${known} Try again in a few minutes, or give lat and lon.`;
  }
  return `I do not know the place "${query}". ${known} Check the spelling, add the state (like "Kuje, FCT"), or give lat and lon.`;
}
