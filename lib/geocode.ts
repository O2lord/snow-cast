// The online geocoder: Open-Meteo's geocoding API (https://open-meteo.com/en/docs/geocoding-api), which is built on
// GeoNames data. It is the fallback for places the gazetteer does not know, such as a village. Free, no key, but
// shared: results are cached by lib/locations.ts, and the source (GeoNames, CC BY 4.0) needs a credit on any page
// that shows these places publicly. Server-side only.
//
// Plain functions that take `fetch` so a script can run them with a fake and no network.

import { isInNigeria } from "./zones";

const SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";
const GET_URL = "https://geocoding-api.open-meteo.com/v1/get";
const TIMEOUT_MS = 8_000;

// One result, already limited to Nigeria. `id` is "om:<GeoNames id>", the same text lib/locations.ts uses as place_id.
export type GeocodeHit = {
  id: string;
  name: string;
  state: string | null; // admin1
  lga: string | null; // admin2
  lat: number;
  lon: number;
  featureCode: string | null; // GeoNames feature code, e.g. PPL (a town), ADM2 (an LGA)
  population: number | null;
};

type RawHit = {
  id?: unknown;
  name?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  country_code?: unknown;
  admin1?: unknown;
  admin2?: unknown;
  feature_code?: unknown;
  population?: unknown;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

function toHit(raw: RawHit): GeocodeHit | null {
  const lat = raw.latitude;
  const lon = raw.longitude;
  const name = str(raw.name);
  if (typeof raw.id !== "number" || !name || typeof lat !== "number" || typeof lon !== "number") return null;
  if (raw.country_code !== undefined && raw.country_code !== "NG") return null;
  if (!isInNigeria(lat, lon)) return null; // the country filter is not trusted on its own
  const code = str(raw.feature_code);
  // Keep towns, villages and administrative areas. Rivers, hills and buildings are not places a farm is "in".
  if (code && !code.startsWith("P") && !code.startsWith("ADM")) return null;
  return {
    id: `om:${raw.id}`,
    name,
    state: str(raw.admin1),
    lga: str(raw.admin2),
    lat,
    lon,
    featureCode: code,
    population: typeof raw.population === "number" ? raw.population : null,
  };
}

async function getJson(url: string, doFetch: typeof fetch): Promise<unknown> {
  const res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`Open-Meteo geocoding failed: ${res.status} ${res.statusText}`);
  return res.json();
}

// Search by name. Open-Meteo matches loosely from 3 letters, so a misspelling can still come back.
export async function geocodeOnline(query: string, opts: { fetch?: typeof fetch; count?: number } = {}): Promise<GeocodeHit[]> {
  const params = new URLSearchParams({
    name: query,
    count: String(opts.count ?? 10),
    language: "en",
    format: "json",
    countryCode: "NG",
  });
  const body = (await getJson(`${SEARCH_URL}?${params}`, opts.fetch ?? fetch)) as { results?: RawHit[] };
  return (body.results ?? []).map(toHit).filter((h): h is GeocodeHit => h !== null);
}

// One place by its "om:<id>" place_id. Null if Open-Meteo does not know it (or it is outside Nigeria).
export async function geocodeById(placeId: string, opts: { fetch?: typeof fetch } = {}): Promise<GeocodeHit | null> {
  const m = /^om:(\d{1,12})$/.exec(placeId);
  if (!m) return null;
  const body = (await getJson(`${GET_URL}?${new URLSearchParams({ id: m[1], language: "en", format: "json" })}`, opts.fetch ?? fetch)) as
    | RawHit
    | { results?: RawHit[] };
  // The endpoint is documented as returning one location; accept a results list too, so a change does not break us.
  const raw = "results" in body && Array.isArray(body.results) ? body.results[0] : (body as RawHit);
  return raw ? toHit(raw) : null;
}
