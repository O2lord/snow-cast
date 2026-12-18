// A short list of Nigerian towns, so a farmer or a model can say "Kano" instead of coordinates.
// Coordinates are approximate town centres. This is the built-in list: it works with no database and no network.
// The full gazetteer (states, LGAs, wards) and the online geocoder sit on top of it, see lib/locations.ts.

import type { PlaceRecord } from "./gazetteer";
import { getZone } from "./zones";

export type Place = { name: string; state: string; lat: number; lon: number };

const PLACES: Place[] = [
  { name: "Kano", state: "Kano", lat: 12.0022, lon: 8.592 },
  { name: "Katsina", state: "Katsina", lat: 12.9908, lon: 7.6018 },
  { name: "Sokoto", state: "Sokoto", lat: 13.0059, lon: 5.2476 },
  { name: "Maiduguri", state: "Borno", lat: 11.8311, lon: 13.151 },
  { name: "Kaduna", state: "Kaduna", lat: 10.5105, lon: 7.4165 },
  { name: "Jos", state: "Plateau", lat: 9.8965, lon: 8.8583 },
  { name: "Abuja", state: "FCT", lat: 9.0765, lon: 7.3986 },
  { name: "Minna", state: "Niger", lat: 9.6139, lon: 6.5569 },
  { name: "Ilorin", state: "Kwara", lat: 8.4966, lon: 4.5421 },
  { name: "Makurdi", state: "Benue", lat: 7.7337, lon: 8.5214 },
  { name: "Ibadan", state: "Oyo", lat: 7.3775, lon: 3.947 },
  { name: "Enugu", state: "Enugu", lat: 6.4584, lon: 7.5464 },
  { name: "Benin City", state: "Edo", lat: 6.335, lon: 5.6037 },
  { name: "Lagos", state: "Lagos", lat: 6.5244, lon: 3.3792 },
  { name: "Port Harcourt", state: "Rivers", lat: 4.8156, lon: 7.0498 },
];

function normalise(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\b(city|state|metropolis)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findPlace(name: string): Place | null {
  const wanted = normalise(name);
  if (!wanted) return null;
  return PLACES.find((p) => normalise(p.name) === wanted) ?? null;
}

export function listPlaceNames(): string[] {
  return PLACES.map((p) => p.name);
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// The built-in towns as gazetteer rows, so they are searched the same way as seeded places.
export function builtinRecords(): PlaceRecord[] {
  return PLACES.map((p) => ({
    id: `builtin:${slug(p.name)}`,
    kind: "town" as const,
    name: p.name,
    state: p.state,
    lga: null,
    lat: p.lat,
    lon: p.lon,
    zone: getZone(p.lat, p.lon),
    source: "builtin",
  }));
}

/** The closest known town to a point, if one is within `maxKm`. Used to name a location from the browser ("Near Abuja"). */
export function nearestPlace(lat: number, lon: number, maxKm = 75): Place | null {
  const rad = (d: number) => (d * Math.PI) / 180;
  const km = (p: Place) => {
    // Haversine distance.
    const dLat = rad(p.lat - lat);
    const dLon = rad(p.lon - lon);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(p.lat)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(a));
  };
  let best: Place | null = null;
  let bestKm = maxKm;
  for (const p of PLACES) {
    const d = km(p);
    if (d <= bestKm) {
      best = p;
      bestKm = d;
    }
  }
  return best;
}
