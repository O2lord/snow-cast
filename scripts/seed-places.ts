// Seeds the `places` table (the gazetteer) from a GeoJSON file of Nigerian boundaries: states, LGAs or wards.
//
//   npx tsx --env-file=.env scripts/seed-places.ts <file.geojson> --kind lga [--dry-run] [--also-states]
//                                                  [--source "seed:hdx-cod-ab"] [--name-field X] [--state-field Y] [--lga-field Z]
//
// Run supabase/schema.sql first (it creates the table). Seeding again is safe: every row has an id made from its
// name, so a second run updates rows in place. Seed states, then LGAs, then wards (or use --also-states with LGAs).
//
// DATA AND LICENCE. This script does not download anything. You pick the data and are responsible for its licence:
//   - Nigeria COD-AB (states, 774 LGAs, wards) on the Humanitarian Data Exchange (data.humdata.org/dataset/cod-ab-nga).
//     Check the licence on its page, and keep the credit it asks for.
//   - GRID3 NGA Operational Wards (CC BY-SA 4.0, share-alike: a database built from it must stay open under the same
//     terms, so ask iLead before putting ward data behind a private product). grid3.org/geospatial-data-nigeria.
// Put the source name and licence in --source so it is stored with every row.
//
// The file must be GeoJSON. Shapefiles and GeoPackages convert with GDAL:
//   ogr2ogr -f GeoJSON lga.geojson input.shp
//   ogr2ogr -f GeoJSON wards.geojson input.gpkg -simplify 0.001     (smaller file; only centres are used)
// The script finds the name columns itself (ADM1_EN / ADM2_EN / ADM3_EN, statename / lganame / wardname, and similar).
// It prints what it found. If it cannot tell, it lists the columns, and you pass --name-field, --state-field, --lga-field.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { foldName } from "../lib/gazetteer";
import { getZone, isInNigeria } from "../lib/zones";

type Kind = "state" | "lga" | "ward";
type Ring = [number, number][];
type Geometry = { type: string; coordinates: unknown } | null;
type Feature = { properties: Record<string, unknown> | null; geometry: Geometry };

const STATE_KEYS = ["ADM1_EN", "ADM1_NAME", "admin1Name", "statename", "StateName", "state_name", "STATE", "state", "NAME_1"];
const LGA_KEYS = ["ADM2_EN", "ADM2_NAME", "admin2Name", "lganame", "LGAName", "lga_name", "LGA", "lga", "NAME_2"];
const WARD_KEYS = ["ADM3_EN", "ADM3_NAME", "admin3Name", "wardname", "WardName", "ward_name", "WARD", "ward", "NAME_3"];
const GENERIC_KEYS = ["shapeName", "name", "NAME", "Name"];

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--") && ["--kind", "--source", "--name-field", "--state-field", "--lga-field"].includes(a)) {
      flags.set(a, next);
      i++;
    } else {
      flags.set(a, true);
    }
  }
  return { file: positional[0], flags };
}

// The first property name (case-insensitive) in `props` that is one of `wanted`.
function findKey(props: Record<string, unknown>, wanted: string[]): string | null {
  const lower = new Map(Object.keys(props).map((k) => [k.toLowerCase(), k]));
  for (const w of wanted) {
    const hit = lower.get(w.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

function ringCentroid(ring: Ring): { area: number; x: number; y: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const f = xj * yi - xi * yj;
    a += f;
    cx += (xj + xi) * f;
    cy += (yj + yi) * f;
  }
  const area = a / 2;
  if (area === 0) {
    const n = ring.length || 1;
    return { area: 0, x: ring.reduce((s, p) => s + p[0], 0) / n, y: ring.reduce((s, p) => s + p[1], 0) / n };
  }
  return { area, x: cx / (6 * area), y: cy / (6 * area) };
}

// The centre of a polygon or of the largest piece of a multipolygon, as [lon, lat]. Flat maths is fine at this scale.
function centreOf(g: Geometry): [number, number] | null {
  if (!g) return null;
  const polygons: Ring[][] =
    g.type === "Polygon" ? [g.coordinates as Ring[]] : g.type === "MultiPolygon" ? (g.coordinates as Ring[][]) : [];
  let best: { area: number; x: number; y: number } | null = null;
  for (const poly of polygons) {
    if (!poly[0] || poly[0].length < 3) continue;
    const c = ringCentroid(poly[0]);
    if (!best || Math.abs(c.area) > Math.abs(best.area)) best = c;
  }
  return best ? [best.x, best.y] : null;
}

// An id made from the name, so seeding twice updates the same rows (a version 5 style UUID).
function idFor(key: string): string {
  const h = createHash("sha1").update(`sowcast:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

type Row = {
  id: string;
  kind: Kind;
  name: string;
  search_name: string;
  state: string | null;
  lga: string | null;
  parent_id: string | null;
  lat: number;
  lon: number;
  zone: string | null;
  source: string;
};

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

async function main() {
  const { file, flags } = parseArgs(process.argv.slice(2));
  const kind = flags.get("--kind");
  if (!file || (kind !== "state" && kind !== "lga" && kind !== "ward")) {
    fail("Usage: npx tsx --env-file=.env scripts/seed-places.ts <file.geojson> --kind state|lga|ward [--dry-run] [--also-states]\nSee the top of scripts/seed-places.ts.");
  }
  const dryRun = flags.has("--dry-run");
  const source = typeof flags.get("--source") === "string" ? (flags.get("--source") as string) : `seed:${basename(file)}`;

  const parsed = JSON.parse(readFileSync(file, "utf8")) as { type?: string; features?: Feature[] };
  const features = parsed.features ?? [];
  if (parsed.type !== "FeatureCollection" || features.length === 0) fail("That file is not a GeoJSON FeatureCollection with features.");
  const sample = features.find((f) => f.properties)?.properties;
  if (!sample) fail("The features have no properties (no names).");

  const own = kind === "state" ? STATE_KEYS : kind === "lga" ? LGA_KEYS : WARD_KEYS;
  const nameKey = (typeof flags.get("--name-field") === "string" ? (flags.get("--name-field") as string) : null) ?? findKey(sample, own) ?? findKey(sample, GENERIC_KEYS);
  const stateKey = kind === "state" ? null : (typeof flags.get("--state-field") === "string" ? (flags.get("--state-field") as string) : null) ?? findKey(sample, STATE_KEYS);
  const lgaKey = kind !== "ward" ? null : (typeof flags.get("--lga-field") === "string" ? (flags.get("--lga-field") as string) : null) ?? findKey(sample, LGA_KEYS);

  console.log(`\nFile: ${file}  (${features.length} features)`);
  console.log(`Kind: ${kind}   Source stored with every row: ${source}`);
  console.log(`Columns used: name = ${nameKey ?? "?"}${kind !== "state" ? `, state = ${stateKey ?? "?"}` : ""}${kind === "ward" ? `, lga = ${lgaKey ?? "?"}` : ""}`);
  if (!nameKey || (kind !== "state" && !stateKey) || (kind === "ward" && !lgaKey)) {
    fail(`I could not tell which columns hold the names. The columns in this file are:\n  ${Object.keys(sample).join(", ")}\nPass --name-field${kind !== "state" ? ", --state-field" : ""}${kind === "ward" ? ", --lga-field" : ""}.`);
  }

  const rows: Row[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  for (const f of features) {
    const props = f.properties ?? {};
    const name = text(props[nameKey]);
    const state = stateKey ? text(props[stateKey]) : "";
    const lga = lgaKey ? text(props[lgaKey]) : "";
    const centre = centreOf(f.geometry);
    if (!name || foldName(name) === "" || (kind !== "state" && !state) || (kind === "ward" && !lga) || !centre) {
      skipped++;
      continue;
    }
    const [lon, lat] = centre;
    if (!isInNigeria(lat, lon)) {
      skipped++;
      continue;
    }
    const stateId = `state:${foldName(state)}`;
    const lgaId = `lga:${foldName(state)}:${foldName(lga)}`;
    let key = kind === "state" ? `state:${foldName(name)}` : kind === "lga" ? `lga:${foldName(state)}:${foldName(name)}` : `ward:${foldName(state)}:${foldName(lga)}:${foldName(name)}`;
    const n = (seen.get(key) ?? 0) + 1; // two wards with one name in one LGA get different ids
    seen.set(key, n);
    if (n > 1) key = `${key}#${n}`;
    rows.push({
      id: idFor(key),
      kind,
      name,
      search_name: foldName(name),
      state: kind === "state" ? null : state,
      lga: kind === "ward" ? lga : null,
      parent_id: kind === "state" ? null : idFor(kind === "lga" ? stateId : lgaId),
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      zone: getZone(lat, lon),
      source,
    });
  }

  // States worked out from the LGAs or wards, with the average of their centres, when no state file was seeded.
  if (flags.has("--also-states") && kind !== "state") {
    const byState = new Map<string, { name: string; lats: number[]; lons: number[] }>();
    for (const r of rows) {
      const e = byState.get(foldName(r.state ?? "")) ?? { name: r.state ?? "", lats: [], lons: [] };
      e.lats.push(r.lat);
      e.lons.push(r.lon);
      byState.set(foldName(r.state ?? ""), e);
    }
    for (const [fold, e] of byState) {
      const lat = e.lats.reduce((s, v) => s + v, 0) / e.lats.length;
      const lon = e.lons.reduce((s, v) => s + v, 0) / e.lons.length;
      rows.push({
        id: idFor(`state:${fold}`),
        kind: "state",
        name: e.name,
        search_name: fold,
        state: null,
        lga: null,
        parent_id: null,
        lat: Math.round(lat * 1e5) / 1e5,
        lon: Math.round(lon * 1e5) / 1e5,
        zone: getZone(lat, lon),
        source: `${source} (centre worked out from its ${kind === "lga" ? "LGAs" : "wards"})`,
      });
    }
  }

  console.log(`Rows ready: ${rows.length}   Skipped (no name, no shape, or outside Nigeria): ${skipped}`);
  for (const r of rows.slice(0, 5)) console.log(`  ${r.kind}  ${r.name}${r.state ? `, ${r.state}` : ""}  (${r.lat}, ${r.lon})  ${r.zone}`);
  if (kind === "lga" && rows.filter((r) => r.kind === "lga").length !== 774) {
    console.log(`  Note: Nigeria has 774 LGAs and this file gave ${rows.filter((r) => r.kind === "lga").length}. Check the file if that is not what you expect.`);
  }
  if (dryRun) {
    console.log("\nDry run: nothing was written.\n");
    return;
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) fail("Set SUPABASE_URL and SUPABASE_SERVICE_KEY (in .env) to write the rows, or use --dry-run.");
  const base = url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const k = key.trim();
  const headers: Record<string, string> = {
    ...(k.startsWith("sb_") ? { apikey: k } : { apikey: k, Authorization: `Bearer ${k}` }),
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  };

  let written = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const res = await fetch(`${base}/places?on_conflict=id`, { method: "POST", headers, body: JSON.stringify(batch) });
    if (!res.ok) fail(`Supabase refused a batch (${res.status}): ${(await res.text()).slice(0, 400)}\nHave you run supabase/schema.sql?`);
    written += batch.length;
    process.stdout.write(`\r  written ${written}/${rows.length}`);
  }
  console.log(`\nDone. ${written} places are in the gazetteer. Keep the data's licence and credit with them.\n`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
