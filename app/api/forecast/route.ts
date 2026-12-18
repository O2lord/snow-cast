import { connection, type NextRequest } from "next/server";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { nearestPlace } from "@/lib/places";
import { runTool } from "@/lib/tools";

/**
 * GET /api/forecast?lat=..&lon=..: the 7-day forecast for a point, for anyone (no sign-in).
 * The home page calls it with the visitor's location from the browser. Only coordinates are accepted, never a
 * farm, so it cannot read anyone's data. Coordinates are rounded to 2 decimals (about 1 km) and not logged.
 */
export async function GET(request: NextRequest) {
  await connection();
  const q = request.nextUrl.searchParams;
  const lat = Number(q.get("lat"));
  const lon = Number(q.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return Response.json({ error: "Give lat and lon as numbers." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const point = { lat: round(lat), lon: round(lon) };

  try {
    // get_forecast with lat/lon never touches the farm store.
    const outcome = await runTool("get_forecast", point, { store: mcpDepsFromEnv().store });
    if (!outcome.ok) {
      return Response.json({ error: outcome.error }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    const near = nearestPlace(point.lat, point.lon);
    const result = { ...(outcome.result as Record<string, unknown>), location: near ? `Near ${near.name}` : "Your location" };
    // Private: the answer depends on where the visitor is. Ten minutes is plenty for a daily forecast.
    return Response.json({ result }, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch (e) {
    console.error("[forecast] failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not get the forecast right now. Please try again." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
