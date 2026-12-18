import { connection, type NextRequest } from "next/server";
import { hazardReaderFromEnv } from "@/lib/hazard-snapshots";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { runTool } from "@/lib/tools";

/**
 * GET /api/lga?id=..: the 7-day forecast and the crops that can be sown now at an LGA's centre, for anyone.
 * Only a gazetteer LGA id is accepted (not coordinates), and answers are kept 30 minutes, which limits calls
 * to the weather service. It holds no farm or farmer data.
 */

const TTL_MS = 30 * 60_000;
const cache = new Map<string, { at: number; body: unknown }>();

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest) {
  await connection();
  const id = request.nextUrl.searchParams.get("id") ?? "";
  try {
    const lga = (await hazardReaderFromEnv().listLgas()).find((l) => l.id === id);
    if (!lga) return fail(404, "Unknown LGA.");

    let hit = cache.get(id);
    if (!hit || Date.now() - hit.at >= TTL_MS) {
      const ctx = { store: mcpDepsFromEnv().store };
      const point = { lat: lga.lat, lon: lga.lon };
      const [forecast, season] = await Promise.all([runTool("get_forecast", point, ctx), runTool("get_crops_in_season", point, ctx)]);
      if (!forecast.ok || !season.ok) return fail(502, "Could not get the forecast for this LGA.");
      hit = { at: Date.now(), body: { name: lga.name, state: lga.state, forecast: forecast.result, season: season.result } };
      cache.set(id, hit);
    }
    return Response.json(hit.body, { headers: { "Cache-Control": "public, max-age=900, s-maxage=1800" } });
  } catch (e) {
    console.error("[lga] failed:", e instanceof Error ? e.message : "unknown error");
    return fail(503, "LGA details are not available.");
  }
}
