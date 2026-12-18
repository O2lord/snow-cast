// Checks lib/farmer-api.ts, the layer behind the website dashboard, with an in-memory store and a fake forecast.
// No server, no sign-in, no network needed:
//   npx tsx scripts/try-farmer-api.ts

import { createMemoryStore } from "../lib/farmers";
import { loadFarmViews, runFarmerTool, type FarmerApiResponse } from "../lib/farmer-api";
import { deriveFlags, type DailyForecast, type Forecast } from "../lib/weather";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

function fakeForecast(rain: number[]): Forecast {
  const days: DailyForecast[] = rain.map((rainMm, i) => {
    const d = new Date("2026-11-30T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), tempMaxC: 31, tempMinC: 22, rainMm, rainProbabilityPct: rainMm > 0 ? 70 : 5 };
  });
  return { lat: 0, lon: 0, timezone: "Africa/Lagos", fetchedAt: "test", days, flags: deriveFlags(days) };
}

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const store = createMemoryStore();
  const deps = { store, today: () => "2026-11-30", fetchForecast: async () => fakeForecast([0, 0, 0, 0, 0, 0, 0]) };
  const call = (user: string, tool: string, input?: unknown): Promise<FarmerApiResponse> => runFarmerTool(tool, input, user, deps);
  const result = (r: FarmerApiResponse): Any => ("result" in r.body ? (r.body.result as Any) : {});
  const error = (r: FarmerApiResponse): string => ("error" in r.body ? r.body.error : "");

  console.log("\n1. What may be called");
  check((await call("ada", "drop_database", {})).status === 404, "an unknown tool is a 404");
  check((await call("ada", "list_farms", [])).status === 400, "an array is not a valid input");
  check((await call("ada", "list_farms", "x")).status === 400, "a string is not a valid input");
  check((await call("ada", "list_farms")).status === 200, "no input at all is fine");

  console.log("\n2. A farmer's journey");
  check(result(await call("ada", "list_farms")).farms.length === 0, "a new person has no farms");
  const kano = await call("ada", "register_farmer", { place: "Kano", name: "Kano" });
  check(kano.status === 200 && result(kano).farm === "Kano", "register_farmer adds a farm for the signed-in person");
  await new Promise((r) => setTimeout(r, 5)); // keep Abuja strictly newer than Kano
  const abuja = await call("ada", "register_farmer", { place: "Abuja", name: "Abuja" });
  const abujaId = result(abuja).farmer_id as string;
  const farms = result(await call("ada", "list_farms")).farms as Any[];
  check(farms.length === 2 && farms[0].name === "Abuja" && farms[0].isDefault, "two farms, the newest is the default");

  const planted = await call("ada", "register_planting", { farmer_id: abujaId, crop: "maize", planted_on: "2026-11-30" });
  const plantingId = result(planted).planting?.id as string;
  check(planted.status === 200 && typeof plantingId === "string", "register_planting saves a crop on a named farm");

  const forecast = await call("ada", "get_forecast", { farmer_id: abujaId });
  check(forecast.status === 200 && Array.isArray(result(forecast).days), "get_forecast returns the days");
  const advice = await call("ada", "get_crop_stage_advice", { farmer_id: abujaId });
  check(advice.status === 200 && result(advice).advice[0].plantingId === plantingId, "get_crop_stage_advice returns each planting's id");
  check(result(await call("ada", "get_crops_in_season", { farmer_id: abujaId })).zoneLabel !== undefined, "get_crops_in_season works for a farm");

  console.log("\n3. Edit and move");
  const kanoId = (farms[1].farmer_id as string);
  const moved = await call("ada", "update_planting", { planting_id: plantingId, move_to_farm: "Kano", planted_on: "2026-11-28" });
  check(moved.status === 200 && result(moved).farm === "Kano", "update_planting moves a crop to another farm and changes its date");
  const views = await loadFarmViews(store, "ada");
  check(views.length === 2 && views[0].name === "Abuja" && views[0].isDefault, "loadFarmViews lists farms default first");
  const kanoView = views.find((v) => v.name === "Kano");
  check(kanoView?.plantings.length === 1 && kanoView.plantings[0].plantedOn === "2026-11-28", "the crop is on Kano now");
  check(views.find((v) => v.name === "Abuja")?.plantings.length === 0, "and gone from Abuja");
  const renamed = await call("ada", "update_farm", { farmer_id: kanoId, new_name: "Kano North" });
  check(renamed.status === 200 && result(renamed).farm === "Kano North", "update_farm renames a farm");

  console.log("\n4. Only your own data");
  check(result(await call("bola", "list_farms")).farms.length === 0, "another person sees none of these farms");
  check((await call("bola", "get_forecast", { farmer_id: kanoId })).status === 400, "another person cannot read your farm by id");
  check((await call("bola", "update_planting", { planting_id: plantingId, irrigated: true })).status === 400, "another person cannot edit your crop");
  check(error(await call("bola", "delete_farm", { farmer_id: kanoId, confirm: true })).includes("does not belong"), "another person cannot delete your farm");
  check((await loadFarmViews(store, "bola")).length === 0, "loadFarmViews shows another person nothing");

  console.log("\n5. Deletes ask first");
  const preview = await call("ada", "delete_planting", { planting_id: plantingId });
  check(result(preview).needs_confirmation === true && result(preview).deleted === false, "delete_planting without confirm only previews");
  check((await loadFarmViews(store, "ada")).find((v) => v.name === "Kano North")?.plantings.length === 1, "the preview deleted nothing");
  const gone = await call("ada", "delete_planting", { planting_id: plantingId, confirm: true });
  check(result(gone).deleted === true, "delete_planting with confirm deletes the crop");

  const noName = await call("ada", "delete_farm", { confirm: true });
  check(noName.status === 400, "delete_farm needs a named farm, even with confirm");
  const farmPreview = await call("ada", "delete_farm", { farm: "Kano North" });
  check(result(farmPreview).needs_confirmation === true, "delete_farm without confirm only previews");
  const farmGone = await call("ada", "delete_farm", { farm: "Kano North", confirm: true });
  check(result(farmGone).deleted === true, "delete_farm with confirm deletes the farm");
  check((await loadFarmViews(store, "ada")).map((v) => v.name).join() === "Abuja", "the other farm is untouched");

  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll farmer API checks passed.");
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
