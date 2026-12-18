// Matching a typed place name against known places. No network, no database, no framework imports.
//
// foldName() makes names comparable ("Kuje LGA", "KUJE", "Kujé" all become "kuje"). scoreName() says how close two
// names are, from 0 to 1, with the same trigram idea Postgres uses in pg_trgm (so the in-memory store and the
// Supabase `places` table order results alike). rankRecords() is the in-memory search that createMemoryPlaceStore()
// and the offline resolver use.

import type { Zone } from "./zones";

// What a gazetteer row is. A "town" is a hand-picked town or city, an "lga" is a Local Government Area (774 of them),
// a "ward" is a ward inside one, a "state" is a state or the FCT.
export type PlaceKind = "state" | "lga" | "ward" | "town";

export type PlaceRecord = {
  id: string; // a UUID for a seeded row, "builtin:<slug>" for the built-in towns
  kind: PlaceKind;
  name: string;
  state: string | null; // the state's name (null for a state itself)
  lga: string | null; // the LGA's name (only wards have one)
  lat: number;
  lon: number;
  zone: Zone | null;
  source: string; // where the row came from, e.g. "builtin", "seed:hdx-cod-ab"
};

// Words people add that are not part of the name. "Benin City" and "Benin" are the same place for our purposes.
const NOISE = /\b(local government area|local government|lga|state|city|metropolis|town|village)\b/g;

export function foldName(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // accents
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`.]/g, "") // "Ado's" and "St. Ann" keep their letters
    .replace(/[^a-z0-9]+/g, " ")
    .replace(NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// The FCT goes by several names, and Nasarawa has two spellings; everything else is compared as folded text.
const STATE_ALIASES: Record<string, string> = {
  "federal capital territory": "fct",
  "abuja fct": "fct",
  "fct abuja": "fct",
  abuja: "fct",
  nassarawa: "nasarawa",
};

export function foldState(input: string): string {
  const f = foldName(input);
  return STATE_ALIASES[f] ?? f;
}

// Does a typed qualifier ("FCT", "kano state", "Federal Capital Territory") point at this state?
export function stateMatches(qualifier: string, state: string | null): boolean {
  if (!state) return false;
  const q = foldState(qualifier);
  const s = foldState(state);
  return q !== "" && (q === s || (q.length >= 3 && s.startsWith(q)));
}

// Trigrams the way pg_trgm makes them: each word is padded with two spaces in front and one behind.
function trigrams(folded: string): Set<string> {
  const out = new Set<string>();
  for (const word of folded.split(" ")) {
    if (!word) continue;
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

// Closeness of two already-folded names, 0 to 1. 1 means identical.
export function similarity(a: string, b: string): number {
  if (a === b) return a === "" ? 0 : 1;
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

// How well a typed query matches a place name. 1 is an exact match after folding. A name that starts with what was
// typed ("kuj" for "kuje") scores at least 0.7, so people typing the first letters still see it.
export function scoreName(foldedQuery: string, name: string): number {
  const f = foldName(name);
  if (f === "" || foldedQuery === "") return 0;
  if (f === foldedQuery) return 1;
  const sim = similarity(foldedQuery, f);
  if (foldedQuery.length >= 3 && f.startsWith(foldedQuery)) return Math.max(sim, 0.7 + 0.2 * (foldedQuery.length / f.length));
  return sim;
}

// When two rows share a name and state (a town, its LGA and its ward), show the most useful one.
const KIND_ORDER: Record<PlaceKind, number> = { town: 0, lga: 1, ward: 2, state: 3 };

export function kindRank(kind: PlaceKind): number {
  return KIND_ORDER[kind];
}

export const MIN_SCORE = 0.45;

export type Scored = { record: PlaceRecord; score: number };

// The best matches in a list of records, best first, at most `limit`. Rows that share a name and state are
// collapsed to the most useful kind.
export function rankRecords(records: PlaceRecord[], foldedQuery: string, limit: number): Scored[] {
  const best = new Map<string, Scored>();
  for (const record of records) {
    const score = scoreName(foldedQuery, record.name);
    if (score < MIN_SCORE) continue;
    const key = `${foldName(record.name)}|${foldState(record.kind === "state" ? record.name : record.state ?? "")}`;
    const seen = best.get(key);
    if (!seen || kindRank(record.kind) < kindRank(seen.record.kind)) best.set(key, { record, score });
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || kindRank(a.record.kind) - kindRank(b.record.kind) || a.record.name.localeCompare(b.record.name))
    .slice(0, limit);
}
