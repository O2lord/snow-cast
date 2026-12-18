import { connection } from "next/server";
import { STATES } from "@/app/_components/NigeriaZonesMap";
import { getCropsInSeason } from "@/lib/crops";
import { todayInLagos } from "@/lib/dates";
import { getTodayForPoints, type TodayWeather } from "@/lib/weather";
import { getZone, type Zone } from "@/lib/zones";

/**
 * GET /api/state-info: a short card for every state on the home page map, for anyone (no sign-in).
 * Each card has today's weather near the middle of the state and the crops whose sowing window is open now in
 * the state's zone. It holds no farm or farmer data. One Open-Meteo call covers all 37 states.
 *
 * The answer is kept in this server's memory for 30 minutes, and requests that arrive while it is being built share
 * one Open-Meteo call, so traffic (or someone hammering the route) cannot multiply calls to Open-Meteo, whether or not
 * a CDN sits in front. If Open-Meteo fails, the cards still have names, zones and crops, and the next try waits one
 * minute. Browsers keep a good answer for 10 minutes.
 */

const TTL_MS = 30 * 60_000;
const FAILED_TTL_MS = 60_000;

const ZONE_NAMES: Record<Zone, string> = {
  north: "Northern savanna",
  middle_belt: "Middle Belt",
  south: "Southern forest and coast",
};

type Point = [number, number];

// The outline paths only use M, L and Z, and a state can have several pieces (islands).
function pieces(d: string): Point[][] {
  return d
    .split("M")
    .filter(Boolean)
    .map((piece) => {
      const n = piece.replace(/[LZ]/g, " ").trim().split(/\s+/).map(Number);
      const pts: Point[] = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
      return pts;
    });
}

// Centre of the state's largest piece (polygon centroid), in map units.
function centre(d: string): Point {
  let best: { area: number; cx: number; cy: number } | null = null;
  for (const pts of pieces(d)) {
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      const f = xj * yi - xi * yj;
      a += f;
      cx += (xj + xi) * f;
      cy += (yj + yi) * f;
    }
    const area = a / 2;
    if (area === 0) continue;
    if (!best || Math.abs(area) > Math.abs(best.area)) best = { area, cx: cx / (6 * area), cy: cy / (6 * area) };
  }
  if (best) return [best.cx, best.cy];
  const first = pieces(d)[0]?.[0] ?? [300, 250];
  return first;
}

// The map's projection, reversed (50 map units per degree of latitude, 10 degrees north at y = 201, and
// 49.42 units per degree of longitude; see PlaceMapBackdrop.tsx).
function toLatLon([x, y]: Point): { lat: number; lon: number } {
  return { lat: 10 - (y - 201) / 50, lon: (x + 122.5) / 49.42 };
}

export type StateInfo = {
  zone: string | null;
  weather: TodayWeather | null;
  plant: { name: string; irrigated: boolean }[];
};

type Payload = { date: string; states: Record<string, StateInfo> };
type Built = { body: Payload; weatherOk: boolean };

// The last answer, and the one being built right now (if any). Both live only as long as the server process.
let cached: { built: Built; at: number; date: string } | null = null;
let building: { date: string; promise: Promise<Built> } | null = null;

async function build(date: string): Promise<Built> {
  const points = STATES.map(([, d]) => toLatLon(centre(d)));

  let weather: (TodayWeather | null)[] = points.map(() => null);
  let weatherOk = true;
  try {
    weather = await getTodayForPoints(points, 1800);
  } catch (e) {
    // The names and crops still work without the weather.
    weatherOk = false;
    console.error("[state-info] weather failed:", e instanceof Error ? e.message : "unknown error");
  }

  const states: Record<string, StateInfo> = {};
  STATES.forEach(([name], i) => {
    let zone: Zone | null = null;
    try {
      zone = getZone(points[i].lat, points[i].lon);
    } catch {
      zone = null;
    }

    // A crop can have both a rain-fed and an irrigated window open; show it once, as rain-fed.
    const open = new Map<string, { name: string; irrigated: boolean }>();
    if (zone) {
      for (const c of getCropsInSeason(zone, date)) {
        const seen = open.get(c.crop);
        if (!seen || (seen.irrigated && !c.requiresIrrigation)) {
          open.set(c.crop, { name: c.displayName, irrigated: c.requiresIrrigation });
        }
      }
    }

    states[name] = { zone: zone ? ZONE_NAMES[zone] : null, weather: weather[i], plant: [...open.values()] };
  });

  return { body: { date, states }, weatherOk };
}

export async function GET() {
  await connection();
  const date = todayInLagos();
  const now = Date.now();

  let built: Built;
  if (cached && cached.date === date && now - cached.at < (cached.built.weatherOk ? TTL_MS : FAILED_TTL_MS)) {
    built = cached.built;
  } else {
    // Everyone who arrives while a build is running waits for that one build.
    if (!building || building.date !== date) {
      const promise = build(date);
      building = { date, promise };
      promise
        .then((b) => {
          cached = { built: b, at: Date.now(), date };
        })
        .catch(() => {})
        .finally(() => {
          if (building?.promise === promise) building = null;
        });
    }
    built = await building.promise;
  }

  return Response.json(built.body, {
    // A failed weather lookup is not handed on for later reuse, so the next visit tries again.
    headers: { "Cache-Control": built.weatherOk ? "public, max-age=600, s-maxage=1800, stale-while-revalidate=3600" : "no-store" },
  });
}
