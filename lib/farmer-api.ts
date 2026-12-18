// What the website's dashboard calls: the same tools the Discord bot and the MCP connector use, run for the
// signed-in person. No Next.js imports, so scripts/try-farmer-api.ts can test it without a server.
//
// The caller is always the signed-in person, identified by their owner ID (their Discord ID, or "acct_..." for an
// email-only account, see ownerChannel in lib/farmers.ts). Every farm tool then only reaches that person's own farms
// (see resolveFarm in lib/tools.ts), so a farmer_id or planting_id that belongs to someone else is refused.
// The browser never says who it is: the session cookie does, in the route.

import { farmLabel, ownerChannel, type FarmerStore } from "./farmers";
import { runTool, TOOLS, type ToolContext } from "./tools";
import { ZONE_LABELS } from "./zones";

export type FarmerApiResponse = { status: number; body: { result: unknown } | { error: string } };

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

export function isFarmerTool(name: string): boolean {
  return TOOL_NAMES.has(name);
}

export async function runFarmerTool(
  toolName: string,
  input: unknown,
  ownerId: string,
  deps: Pick<ToolContext, "store" | "today" | "fetchForecast" | "locations">,
): Promise<FarmerApiResponse> {
  if (!isFarmerTool(toolName)) return { status: 404, body: { error: "No such action." } };
  if (input !== undefined && (typeof input !== "object" || input === null || Array.isArray(input))) {
    return { status: 400, body: { error: "The input must be an object." } };
  }

  const outcome = await runTool(toolName, input ?? {}, { ...deps, caller: { ownerId } });
  return outcome.ok ? { status: 200, body: { result: outcome.result } } : { status: 400, body: { error: outcome.error } };
}

export type PlantingView = {
  id: string;
  crop: string; // canonical crop id, e.g. "maize"
  plantedOn: string; // YYYY-MM-DD
  irrigated: boolean;
};

export type FarmView = {
  id: string;
  name: string; // "your farm" when the farm was registered without a name
  named: boolean; // false when the farm has no name of its own
  zoneLabel: string;
  lat: number;
  lon: number;
  isDefault: boolean;
  plantings: PlantingView[];
};

// The signed-in person's farms with their crops, default farm first. Used to render the dashboard on the server.
export async function loadFarmViews(store: FarmerStore, ownerId: string): Promise<FarmView[]> {
  const farms = await store.listFarmers(ownerChannel(ownerId), ownerId);
  return Promise.all(
    farms.map(async (f, i) => ({
      id: f.id,
      name: farmLabel(f),
      named: f.name !== null,
      zoneLabel: ZONE_LABELS[f.zone],
      lat: f.lat,
      lon: f.lon,
      isDefault: i === 0,
      plantings: (await store.listPlantings(f.id)).map((p) => ({
        id: p.id,
        crop: p.crop,
        plantedOn: p.plantedOn,
        irrigated: p.irrigated,
      })),
    })),
  );
}
