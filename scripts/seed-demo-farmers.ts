// Demo farmers for testing the maps: every state and the FCT, marked channel 'demo' so they can be removed in one go.
// They never get alerts (those go to Discord farms only) and are counted only where SHOW_DEMO_DATA=true.
//
//   npx tsx --env-file=.env scripts/seed-demo-farmers.ts            (removes old demo rows, then adds new ones)
//   npx tsx --env-file=.env scripts/seed-demo-farmers.ts --remove   (removes all demo rows; their crops go with them)

import { readFileSync } from "node:fs";
import { listCrops } from "../lib/crops";
import { createSupabaseHazardReader, makeRequest, nearestLga, type LgaCentre } from "../lib/hazard-snapshots";
import { getZone } from "../lib/zones";

type Point = [number, number]; // [lon, lat], as in GeoJSON
type Polygon = Point[][];

function lgaShapes(): Map<string, Polygon[]> {
  const geo = JSON.parse(readFileSync("public/data/nga-lgas.geojson", "utf8")) as {
    features: { properties: { id: string }; geometry: { type: string; coordinates: unknown } }[];
  };
  return new Map(geo.features.map((f) => [f.properties.id, (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Polygon[]]));
}

// Even-odd test across every ring, so holes are left out.
function inside([x, y]: Point, polygons: Polygon[]): boolean {
  let odd = false;
  for (const ring of polygons.flat())
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
    }
  return odd;
}

// The same numbers on every run for the same LGA.
function random(seed: string): () => number {
  let a = [...seed].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Farms in small "villages" spread over the LGA. Every point is inside its boundary and nearer to its own centre
// than to any other, so the counts per LGA stay exactly as planned.
function scatter(lga: LgaCentre, polygons: Polygon[], n: number, all: LgaCentre[]): { lat: number; lon: number }[] {
  const next = random(lga.id);
  const fits = (p: Point) => inside(p, polygons) && nearestLga(all, p[1], p[0])?.lga.id === lga.id;
  const points = polygons.flat(2);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const pick = (make: () => Point, fallback: Point): Point => {
    for (let tries = 0; tries < 300; tries++) {
      const p = make();
      if (fits(p)) return p;
    }
    return fallback;
  };
  const between = (values: number[]) => {
    const min = values.reduce((m, v) => Math.min(m, v), Infinity);
    const max = values.reduce((m, v) => Math.max(m, v), -Infinity);
    return min + next() * (max - min);
  };
  const centre: Point = [lga.lon, lga.lat];
  const villages = Array.from({ length: Math.ceil(n / 5) }, () => pick(() => [between(xs), between(ys)], centre));
  return Array.from({ length: n }, () => {
    const [x, y] = villages[Math.floor(next() * villages.length)];
    const [lon, lat] = pick(() => [x + (next() - 0.5) * 0.04, y + (next() - 0.5) * 0.04], [x, y]);
    return { lat, lon };
  });
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set.");
  const request = makeRequest({ url, key });

  // Only the rows this script made, so another 'demo' farm (such as the one in MCP_DEMO_FARMER_ID) is left alone.
  await request("farmers?channel=eq.demo&external_id=like.demo-*", { method: "DELETE", prefer: "return=minimal" });
  if (process.argv.includes("--remove")) return console.log("Removed all demo farmers.");

  const lgas = await createSupabaseHazardReader({ url, key }).listLgas();
  const shapes = lgaShapes();
  const byState = new Map<string, LgaCentre[]>();
  for (const l of lgas) if (l.state) byState.set(l.state, [...(byState.get(l.state) ?? []), l]);

  // Per state: one LGA big enough to show publicly (6, 14 or 55 people), and one with 2 that must stay hidden.
  const farms: Record<string, unknown>[] = [];
  [...byState.keys()].sort().forEach((state, s) => {
    const [shown, hidden] = byState.get(state)!;
    const groups: [LgaCentre | undefined, number][] = [
      [shown, s % 12 === 0 ? 55 : s % 3 === 0 ? 14 : 6],
      [hidden, 2],
    ];
    for (const [lga, n] of groups) {
      if (!lga) continue;
      for (const [i, { lat, lon }] of scatter(lga, shapes.get(lga.id) ?? [], n, lgas).entries()) {
        farms.push({
          channel: "demo",
          external_id: `demo-${lga.id}-${i}`,
          name: "Demo farm",
          lat,
          lon,
          zone: getZone(lat, lon),
        });
      }
    }
  });

  const added = await request<{ id: string }[]>("farmers?select=id", { method: "POST", body: farms, prefer: "return=representation" });

  const crops = listCrops();
  const plantings = added.map((f, i) => ({
    farmer_id: f.id,
    crop: crops[i % crops.length].crop,
    planted_on: new Date(Date.now() - (i % 90) * 86_400_000).toISOString().slice(0, 10),
    irrigated: i % 4 === 0,
  }));
  await request("plantings", { method: "POST", body: plantings, prefer: "return=minimal" });

  console.log(`Added ${added.length} demo farmers in ${byState.size} states, one crop each.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
