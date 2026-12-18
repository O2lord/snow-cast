// Builds the small LGA boundary file the public map draws: public/data/nga-lgas.geojson.
//
//   npx tsx scripts/build-lga-boundaries.ts [input.geojson] [--tolerance 0.004] [--decimals 3]
//
// Input defaults to data/nga_admin_boundaries.geojson/nga_admin2.geojson (the HDX COD-AB LGA file, about 5.8 MB). The
// output keeps only the shapes, simplified (Douglas-Peucker, tolerance in degrees: 0.004 is about 450 m) with
// coordinates rounded to 3 decimals (about 110 m), and ONE property per LGA: `id`, the same id scripts/seed-places.ts gave
// the LGA in the `places` table. The map joins that id to the levels from /api/hazards, so the file carries no names or
// anything else, and it must be rebuilt only if the LGAs are seeded from a different file.
//
// Neighbouring LGAs are simplified one at a time, so along a shared border a hairline gap or overlap can appear. At the
// zoom of a national map that is invisible. If the file is still too big, raise --tolerance (0.008 is about 900 m).
//
// This uses the boundary data you downloaded. Keep the credit the HDX licence asks for on any page that shows it
// (BUILD.md Phase 2 still has "read the licence" open).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { foldName } from "../lib/gazetteer";
import { isInNigeria } from "../lib/zones";

type Pt = [number, number];
type Ring = Pt[];
type Feature = { properties: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } | null };

const STATE_KEYS = ["ADM1_EN", "ADM1_NAME", "admin1Name", "statename", "StateName", "state_name", "STATE", "state", "NAME_1"];
const LGA_KEYS = ["ADM2_EN", "ADM2_NAME", "admin2Name", "lganame", "LGAName", "lga_name", "LGA", "lga", "NAME_2"];
const GENERIC_KEYS = ["shapeName", "name", "NAME", "Name"];

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function findKey(props: Record<string, unknown>, wanted: string[]): string | null {
  const lower = new Map(Object.keys(props).map((k) => [k.toLowerCase(), k]));
  for (const w of wanted) {
    const hit = lower.get(w.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

// Same id as scripts/seed-places.ts (keep the two in step).
function idFor(key: string): string {
  const h = createHash("sha1").update(`sowcast:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Same centre as scripts/seed-places.ts, used only to skip the features the seed skips (so duplicate names get the same #n).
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

function polygonsOf(g: Feature["geometry"]): Ring[][] {
  if (!g) return [];
  return g.type === "Polygon" ? [g.coordinates as Ring[]] : g.type === "MultiPolygon" ? (g.coordinates as Ring[][]) : [];
}

function centreOf(polygons: Ring[][]): [number, number] | null {
  let best: { area: number; x: number; y: number } | null = null;
  for (const poly of polygons) {
    if (!poly[0] || poly[0].length < 3) continue;
    const c = ringCentroid(poly[0]);
    if (!best || Math.abs(c.area) > Math.abs(best.area)) best = c;
  }
  return best ? [best.x, best.y] : null;
}

function perpDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// Douglas-Peucker on an open run of points (iterative, so a long coastline cannot overflow the stack).
function simplifyLine(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDistance(pts[i], pts[s], pts[e]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > tol) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

// A ring starts and ends on the same point, which breaks line simplification, so split it at the point farthest from the start.
function simplifyRing(ring: Ring, tol: number): Ring | null {
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  if (pts.length < 3) return null;
  let far = 1;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const a = simplifyLine(pts.slice(0, far + 1), tol);
  const b = simplifyLine([...pts.slice(far), pts[0]], tol);
  const out = [...a, ...b.slice(1)]; // ends on pts[0] again: closed
  return out.length >= 4 ? out : null;
}

function round(r: Ring, decimals: number): Ring {
  const f = 10 ** decimals;
  const out: Ring = [];
  for (const [x, y] of r) {
    const p: Pt = [Math.round(x * f) / f, Math.round(y * f) / f];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p); // rounding can make neighbours equal
  }
  return out.length >= 4 ? out : [];
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name: string, fallback: number) => {
    const i = args.indexOf(name);
    const v = i === -1 ? NaN : Number(args[i + 1]);
    return Number.isFinite(v) ? v : fallback;
  };
  const tolerance = opt("--tolerance", 0.004);
  const decimals = Math.max(2, Math.min(5, Math.round(opt("--decimals", 3))));
  const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const input = positional[0] ?? "data/nga_admin_boundaries.geojson/nga_admin2.geojson";
  const output = "public/data/nga-lgas.geojson";

  const parsed = JSON.parse(readFileSync(input, "utf8")) as { type?: string; features?: Feature[] };
  const features = parsed.features ?? [];
  if (parsed.type !== "FeatureCollection" || features.length === 0) fail(`${input} is not a GeoJSON FeatureCollection with features.`);
  const sample = features.find((f) => f.properties)?.properties;
  if (!sample) fail("The features have no properties (no names).");
  const nameKey = findKey(sample, LGA_KEYS) ?? findKey(sample, GENERIC_KEYS);
  const stateKey = findKey(sample, STATE_KEYS);
  if (!nameKey || !stateKey) fail(`I could not tell which columns hold the LGA and state names. Columns: ${Object.keys(sample).join(", ")}`);

  const seen = new Map<string, number>();
  const out: { type: "Feature"; properties: { id: string }; geometry: { type: "MultiPolygon"; coordinates: Ring[][] } }[] = [];
  let skipped = 0;
  let fallbacks = 0;

  for (const f of features) {
    const props = f.properties ?? {};
    const name = text(props[nameKey]);
    const state = text(props[stateKey]);
    const polygons = polygonsOf(f.geometry);
    const centre = centreOf(polygons);
    // The same skips as the seed script, so the same features get the same ids.
    if (!name || foldName(name) === "" || !state || !centre || !isInNigeria(centre[1], centre[0])) {
      skipped++;
      continue;
    }
    let key = `lga:${foldName(state)}:${foldName(name)}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) key = `${key}#${n}`;

    const coordinates: Ring[][] = [];
    for (const poly of polygons) {
      // A polygon whose outer ring collapses below the tolerance is a speck: drop it with its holes.
      const outerS = poly[0] ? simplifyRing(poly[0], tolerance) : null;
      const outer = outerS ? round(outerS, decimals) : [];
      if (outer.length < 4) continue;
      const rings: Ring[] = [outer];
      for (const hole of poly.slice(1)) {
        const hs = simplifyRing(hole, tolerance);
        const h = hs ? round(hs, decimals) : [];
        if (h.length >= 4) rings.push(h);
      }
      coordinates.push(rings);
    }
    if (coordinates.length === 0) {
      // Every piece was smaller than the tolerance: keep the largest piece as it was, rounded, so the LGA is not missing.
      const largest = polygons.filter((p) => p[0]?.length >= 4).sort((a, b) => Math.abs(ringCentroid(b[0]).area) - Math.abs(ringCentroid(a[0]).area))[0];
      const r = largest ? round(largest[0], decimals) : [];
      if (r.length < 4) {
        skipped++;
        continue;
      }
      coordinates.push([r]);
      fallbacks++;
    }
    out.push({ type: "Feature", properties: { id: idFor(key) }, geometry: { type: "MultiPolygon", coordinates } });
  }

  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({ type: "FeatureCollection", features: out }));
  const kb = Math.round(statSync(output).size / 1024);
  console.log(`\nRead ${features.length} features from ${input}`);
  console.log(`Wrote ${out.length} LGAs to ${output}: ${kb} KB (tolerance ${tolerance}, ${decimals} decimals)`);
  console.log(`Skipped ${skipped}; kept ${fallbacks} tiny LGA(s) unsimplified.`);
  if (out.length !== 774) console.log(`Note: Nigeria has 774 LGAs and this gave ${out.length}.`);
  if (kb > 1200) console.log("That is large for a web page: try --tolerance 0.008.");
  console.log("");
}

main();
