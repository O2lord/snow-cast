// Exercises lib/tools.ts and lib/farmers.ts end to end with an in-memory store.
//   npx tsx scripts/try-tools.ts          fake forecasts, repeatable
//   npx tsx scripts/try-tools.ts --live   also fetches real forecasts for Kano, Abuja and Lagos

import { createFarmer, createMemoryStore } from "../lib/farmers";
import { runTool, TOOLS, toAnthropicTools, type ToolContext } from "../lib/tools";
import { deriveFlags, type DailyForecast, type Forecast } from "../lib/weather";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

function fakeForecast(startDate: string, rain: number[], tempMax = 31): Forecast {
  const days: DailyForecast[] = rain.map((rainMm, i) => {
    const d = new Date(`${startDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return {
      date: d.toISOString().slice(0, 10),
      tempMaxC: tempMax,
      tempMinC: 22,
      rainMm,
      rainProbabilityPct: rainMm > 0 ? 70 : 5,
    };
  });
  return { lat: 0, lon: 0, timezone: "Africa/Lagos", fetchedAt: "test", days, flags: deriveFlags(days) };
}

// Pull a typed result out of a successful outcome.
async function call(name: string, input: unknown, ctx: ToolContext) {
  const out = await runTool(name, input, ctx);
  return out;
}
// Loose shape for poking at tool results in a test script.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;

async function main() {
  const live = process.argv.includes("--live");
  const store = createMemoryStore();
  let forecast = fakeForecast("2026-11-30", [0, 0, 0, 0, 0, 0, 0]);
  const ctx: ToolContext = {
    store,
    today: () => "2026-11-30",
    fetchForecast: async () => forecast,
  };

  console.log("\n0. Tool definitions");
  check(TOOLS.length === 11, "eleven tools are defined");
  check(
    TOOLS.every((t) => t.title && typeof t.annotations.readOnlyHint === "boolean"),
    "every tool has a title and annotations",
  );
  check(
    TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name).sort().join() ===
      "delete_farm,delete_planting,register_farmer,register_planting,update_farm,update_planting",
    "only the register, update and delete tools write data",
  );
  check(
    TOOLS.filter((t) => t.annotations.destructiveHint).map((t) => t.name).sort().join() === "delete_farm,delete_planting",
    "only the two delete tools are marked destructive",
  );
  check(
    toAnthropicTools().every((t) => t.name && t.description && t.input_schema.type === "object"),
    "every tool has a name, description and schema",
  );

  console.log("\n1. get_forecast by place");
  let out = await call("get_forecast", { place: "Kano" }, ctx);
  check(out.ok, "Kano resolves");
  if (out.ok) {
    const r = out.result as Any;
    check(r.zone === "north", "Kano is in the north zone");
    check(r.flags.drySpell?.days === 7, "dry week is flagged");
    console.log("  summary:", r.summary.join(" "));
  }
  out = await call("get_forecast", { place: "Atlantis" }, ctx);
  check(!out.ok && out.error.includes("Known places"), "unknown place gives a helpful error");
  out = await call("get_forecast", { lat: 51.5, lon: -0.12 }, ctx);
  check(!out.ok && out.error.includes("outside Nigeria"), "location outside Nigeria is refused");
  out = await call("get_forecast", {}, ctx);
  check(!out.ok, "no location gives an error");

  console.log("\n2. get_crops_in_season");
  for (const place of ["Kano", "Abuja", "Lagos"]) {
    out = await call("get_crops_in_season", { place }, ctx);
    if (out.ok) {
      const r = out.result as Any;
      console.log(
        `  ${place} ${r.date}: rain-fed [${r.rainFed.map((c: Any) => c.crop).join(", ")}], irrigated [${r.needsIrrigation
          .map((c: Any) => c.crop)
          .join(", ")}]`,
      );
      check(r.rainFed.length === 0, `${place}: nothing rain-fed in late November`);
      check(r.needsIrrigation.length > 0, `${place}: dry-season crops are listed as needing irrigation`);
    } else check(false, `${place} failed: ${out.error}`);
  }
  out = await call("get_crops_in_season", { place: "Kano", date: "2026-06-20" }, ctx);
  if (out.ok) {
    const crops = (out.result as Any).rainFed.map((c: Any) => c.crop);
    check(crops.includes("maize") && crops.includes("sorghum"), "Kano in June: maize and sorghum are rain-fed");
  }
  out = await call("get_crops_in_season", { place: "Lagos", date: "2026-06-20" }, ctx);
  if (out.ok) {
    const notes = (out.result as Any).notes.join(" ");
    check(notes.includes("Sorghum") && notes.includes("Millet"), "Lagos: sorghum and millet noted as not grown here");
  }
  out = await call("get_crops_in_season", { place: "Kano", date: "20-06-2026" }, ctx);
  check(!out.ok, "bad date format is refused");

  console.log("\n3. register_planting");
  const abuja = await createFarmer(store, { channel: "discord", externalId: "u1", name: "Amina", lat: 9.0765, lon: 7.3986 });
  const kano = await createFarmer(store, { channel: "discord", externalId: "u2", name: "Musa", lat: 12.0022, lon: 8.592 });
  check(abuja.zone === "middle_belt" && kano.zone === "north", "farmers get the right zones");
  const again = await createFarmer(store, { channel: "discord", externalId: "u1", lat: 9.0765, lon: 7.3986 });
  check(again.id === abuja.id && !again.created && again.name === "Amina", "registering again updates, not duplicates");

  out = await call("register_planting", { farmer_id: abuja.id, crop: "Maize", planted_on: "2026-05-20" }, ctx);
  let abujaPlantingId = "";
  if (out.ok) {
    const r = out.result as Any;
    abujaPlantingId = r.planting.id;
    check(r.planting.crop === "maize", "crop name is normalised");
    check(r.planting.irrigated === false, "Abuja May planting is inferred as rain-fed");
    check(r.warnings.length === 0, "no warning inside the sowing window");
    console.log("  harvest window:", r.harvestWindow);
  } else check(false, `register failed: ${out.error}`);

  out = await call("register_planting", { farmer_id: kano.id, crop: "maize", planted_on: "2026-11-30" }, ctx);
  if (out.ok) check((out.result as Any).planting.irrigated === true, "Kano November maize is inferred as irrigated");
  else check(false, `register failed: ${out.error}`);

  out = await call("register_planting", { farmer_id: kano.id, crop: "maize", planted_on: "2026-05-20" }, ctx);
  if (out.ok) check((out.result as Any).warnings.length === 1, "Kano May maize warns it is outside the usual window");
  else check(false, `register failed: ${out.error}`);

  out = await call("register_planting", { farmer_id: kano.id, crop: "wheat" }, ctx);
  check(!out.ok && out.error.includes("Supported crops"), "unknown crop lists supported crops");
  out = await call("register_planting", { farmer_id: "nobody", crop: "maize" }, ctx);
  check(!out.ok, "unknown farmer is refused");
  out = await call("register_planting", { farmer_id: kano.id, crop: "maize", planted_on: "2024-01-01" }, ctx);
  check(!out.ok, "a planting date years ago is refused");
  out = await call("register_planting", { crop: "maize" }, ctx);
  check(!out.ok, "no farmer and no default farmer is refused");

  console.log("\n4. get_crop_stage_advice");
  ctx.today = () => "2026-07-12";
  forecast = fakeForecast("2026-07-12", [0, 0, 0, 0, 0, 0, 0]);
  out = await call("get_crop_stage_advice", { farmer_id: abuja.id, crop: "maize" }, ctx);
  if (out.ok) {
    const a = (out.result as Any).advice[0];
    check(a.stage?.id === "flowering", "Abuja maize planted May 20 is at flowering on July 12");
    check(a.items.some((i: Any) => i.code === "DRY_SPELL"), "dry week during flowering gives a DRY_SPELL warning");
  } else check(false, `advice failed: ${out.error}`);

  out = await call("get_crop_stage_advice", { farmer_id: abuja.id, planting_id: abujaPlantingId }, ctx);
  check(out.ok && (out.result as Any).advice.length === 1, "planting_id selects exactly one planting");
  out = await call("get_crop_stage_advice", { farmer_id: abuja.id, crop: "maize", planting_id: "missing" }, ctx);
  check(!out.ok, "unknown planting_id gives an error");
  out = await call("get_crop_stage_advice", { farmer_id: abuja.id, crop: "rice" }, ctx);
  check(!out.ok && out.error.includes("No rice planting"), "asking about an unplanted crop explains what to do");

  out = await call("get_crop_stage_advice", { crop: "maize", planted_on: "2026-05-20", place: "Abuja" }, ctx);
  check(out.ok, "one-off question with crop, date and place works");
  out = await call("get_crop_stage_advice", { planted_on: "2026-05-20", place: "Abuja" }, ctx);
  check(!out.ok, "one-off question without a crop is refused");

  // Kano in winter: a farmer with nothing growing must not get dry-spell warnings.
  ctx.today = () => "2026-12-20";
  forecast = fakeForecast("2026-12-20", [0, 0, 0, 0, 0, 0, 0]);
  const nothing = await createFarmer(store, { channel: "discord", externalId: "u3", lat: 12.0, lon: 8.5 });
  out = await call("get_crop_stage_advice", { farmer_id: nothing.id }, ctx);
  check(!out.ok && out.error.includes("No plantings"), "farmer with no plantings gets no weather warnings");

  console.log("\n5. default farmer (MCP demo fallback)");
  const demoCtx: ToolContext = { ...ctx, defaultFarmerId: abuja.id, today: () => "2026-07-12" };
  forecast = fakeForecast("2026-07-12", [0, 0, 30, 0, 0, 0, 0]);
  out = await call("get_crop_stage_advice", {}, demoCtx);
  check(out.ok, "no farmer_id falls back to the default farmer");
  out = await call("get_forecast", {}, demoCtx);
  check(out.ok, "get_forecast falls back to the default farmer's location");

  console.log("\n5b. register_farmer (how chat apps get a farmer_id)");
  out = await call("register_farmer", { place: "Kano", name: "Ada" }, ctx);
  let chatFarmerId = "";
  if (out.ok) {
    const r = out.result as Any;
    chatFarmerId = r.farmer_id;
    check(typeof r.farmer_id === "string" && r.farmer_id.length > 0, "returns a farmer_id");
    check(r.zone === "north", "Kano is in the north zone");
    check(r.message.includes(r.farmer_id), "message tells the user their farmer_id");
  } else check(false, `register_farmer failed: ${out.error}`);
  out = await call("register_farmer", { place: "Kano" }, ctx);
  check(out.ok && (out.result as Any).farmer_id !== chatFarmerId, "registering again makes a new farmer, not a copy of the first");
  out = await call("register_farmer", { lat: 9.07, lon: 7.4 }, ctx);
  check(out.ok && (out.result as Any).zone === "middle_belt", "lat and lon work");
  out = await call("register_farmer", {}, demoCtx);
  check(!out.ok, "no location is refused, even when a demo farmer exists");
  out = await call("register_farmer", { place: "Atlantis" }, ctx);
  check(!out.ok && out.error.includes("Known places"), "unknown place gives a helpful error");
  out = await call("register_farmer", { lat: 51.5, lon: -0.12 }, ctx);
  check(!out.ok && out.error.includes("outside Nigeria"), "location outside Nigeria is refused");
  out = await call("register_farmer", { lat: 9.07 }, ctx);
  check(!out.ok, "lat without lon is refused");
  ctx.today = () => "2026-07-12";
  out = await call("register_planting", { farmer_id: chatFarmerId, crop: "maize", planted_on: "2026-07-01" }, ctx);
  check(out.ok, "the new farmer_id works with register_planting");
  out = await call("get_crop_stage_advice", { farmer_id: chatFarmerId }, ctx);
  check(out.ok && (out.result as Any).advice.length === 1, "and with get_crop_stage_advice");
  out = await call("register_planting", { crop: "maize" }, ctx);
  check(!out.ok && out.error.includes("register_farmer"), "planting without a farmer points to register_farmer");

  console.log("\n5c. A linked Discord account with several farms");
  const linked: ToolContext = { ...ctx, caller: { ownerId: "1000000001" }, today: () => "2026-07-12" };
  forecast = fakeForecast("2026-07-12", [0, 0, 0, 0, 0, 0, 0]);
  out = await call("list_farms", {}, linked);
  check(out.ok && (out.result as Any).farms.length === 0, "a new account has no farms");
  out = await call("register_farmer", { place: "Kano", name: "Kano farm" }, linked);
  check(out.ok && (out.result as Any).farm_count === 1, "the first farm is saved");
  out = await call("register_farmer", { place: "Abuja", name: "Abuja farm" }, linked);
  check(out.ok && (out.result as Any).farm === "Abuja farm" && (out.result as Any).farm_count === 2, "a new name adds a second farm");
  out = await call("list_farms", {}, linked);
  if (out.ok) {
    const r = out.result as Any;
    check(r.farms.length === 2, "list_farms shows both farms");
    check(r.farms[0].name === "Abuja farm" && r.farms[0].isDefault === true, "the newest farm is the default and comes first");
  } else check(false, `list_farms failed: ${out.error}`);

  out = await call("register_planting", { farm: "kano farm", crop: "maize", planted_on: "2026-07-01" }, linked);
  check(out.ok && (out.result as Any).farm === "Kano farm", "register_planting can name a farm, ignoring capital letters");
  out = await call("get_crop_stage_advice", {}, linked);
  check(!out.ok && out.error.includes("No plantings"), "with no farm named, the default farm is used, and it has no crops");
  out = await call("get_crop_stage_advice", { farm: "Kano farm" }, linked);
  check(out.ok && (out.result as Any).advice.length === 1 && (out.result as Any).location === "Kano farm", "naming the farm finds its crops");
  out = await call("get_forecast", { farm: "Abuja farm" }, linked);
  check(out.ok && (out.result as Any).zone === "middle_belt", "get_forecast can name a farm");
  out = await call("get_forecast", {}, linked);
  check(out.ok && (out.result as Any).location === "Abuja farm", "get_forecast with nothing named uses the default farm");

  out = await call("get_forecast", { farm: "Lagos farm" }, linked);
  check(!out.ok && out.error.includes("no farm named") && out.error.includes("Kano farm"), "an unknown farm name lists the real ones");
  out = await call("get_forecast", { farmer_id: abuja.id }, linked);
  check(!out.ok && out.error.includes("does not belong"), "someone else's farmer_id is refused");
  const ownId = ((await call("list_farms", {}, linked)) as Any).result.farms[1].farmer_id as string;
  out = await call("get_forecast", { farmer_id: ownId }, linked);
  check(out.ok && (out.result as Any).location === "Kano farm", "your own farmer_id still works");
  out = await call("get_forecast", { farmer_id: ownId, farm: "Abuja farm" }, linked);
  check(!out.ok && out.error.includes("different farms"), "a farmer_id and a farm name that disagree are refused");
  out = await call("get_forecast", { farm: "Kano farm" }, ctx);
  check(!out.ok && out.error.includes("linked to your Sowcast"), "farm names are refused for anonymous callers");

  out = await call("register_farmer", { place: "Lagos" }, linked);
  check(
    out.ok && (out.result as Any).farm === "Abuja farm" && (out.result as Any).farm_count === 2 && (out.result as Any).zone === "south",
    "registering with no name moves the default farm instead of adding one",
  );
  check(out.ok && (out.result as Any).message.includes("No name was given"), "and the message says so");
  out = await call("list_farms", {}, { ...ctx, caller: { ownerId: "1000000002" } });
  check(out.ok && (out.result as Any).farms.length === 0, "another account sees none of those farms");

  console.log("\n5d. Editing and deleting");
  const farmsNow = async (c: ToolContext = linked) => ((await call("list_farms", {}, c)) as Any).result.farms as Any[];
  out = await call("update_farm", { farm: "Abuja farm", new_name: "Lagos farm" }, linked);
  check(out.ok && (out.result as Any).farm === "Lagos farm", "update_farm renames a farm");
  out = await call("update_farm", { farm: "Lagos farm", new_name: "kano FARM" }, linked);
  check(!out.ok && out.error.includes("already have"), "renaming to a name you already use is refused");
  out = await call("update_farm", { farm: "Kano farm" }, linked);
  check(!out.ok && out.error.includes("what to change"), "update_farm with no change is refused");
  // The move below must be clearly newer than the earlier saves: timestamps are in milliseconds.
  await new Promise((resolve) => setTimeout(resolve, 5));
  out = await call("update_farm", { farm: "Kano farm", new_name: "Abuja farm", place: "Abuja" }, linked);
  check(out.ok && (out.result as Any).zone === "middle_belt", "update_farm renames and moves in one call");
  check((await farmsNow())[0].name === "Abuja farm", "a moved farm becomes the default");
  out = await call("update_farm", { farm: "Lagos farm", new_name: "Lagos" }, linked);
  check((await farmsNow())[0].name === "Abuja farm", "a rename alone does not change the default");
  out = await call("update_farm", { new_name: "x" }, ctx);
  check(!out.ok && out.error.includes("farmer_id"), "an anonymous caller cannot edit without a farmer_id");

  out = await call("get_crop_stage_advice", { farm: "Abuja farm" }, linked);
  const pid = out.ok ? ((out.result as Any).advice[0].plantingId as string) : "";
  check(pid !== "", "the maize planting is on the farm that was renamed");
  out = await call("update_planting", { planting_id: pid, planted_on: "2026-07-05", irrigated: true }, linked);
  check(out.ok && (out.result as Any).planting.plantedOn === "2026-07-05" && (out.result as Any).planting.irrigated === true, "update_planting changes the date and irrigation");
  out = await call("update_planting", { planting_id: pid, crop: "wheat" }, linked);
  check(!out.ok && out.error.includes("Supported crops"), "an unknown crop is refused");
  out = await call("update_planting", { planting_id: pid }, linked);
  check(!out.ok && out.error.includes("what to change"), "update_planting with no change is refused");
  out = await call("update_planting", { planting_id: pid, planted_on: "2020-01-01" }, linked);
  check(!out.ok && out.error.includes("more than a year ago"), "a planting date years ago is refused");
  out = await call("update_planting", { planting_id: pid, move_to_farm: "Nowhere" }, linked);
  check(!out.ok && out.error.includes("no farm named"), "moving to an unknown farm is refused");
  out = await call("update_planting", { planting_id: pid, irrigated: false }, { ...ctx, caller: { ownerId: "1000000002" } });
  check(!out.ok && out.error.includes("could not find"), "another account cannot edit your planting");
  out = await call("update_planting", { planting_id: pid, irrigated: false }, ctx);
  check(!out.ok && out.error.includes("farmer_id"), "an anonymous caller cannot edit without a farmer_id");

  out = await call("update_planting", { planting_id: pid, move_to_farm: "lagos" }, linked);
  check(out.ok && (out.result as Any).farm === "Lagos", "update_planting moves a planting to another farm");
  out = await call("get_crop_stage_advice", { farm: "Lagos" }, linked);
  check(out.ok && (out.result as Any).advice.length === 1, "the planting is now on the new farm");
  out = await call("get_crop_stage_advice", { farm: "Abuja farm" }, linked);
  check(!out.ok && out.error.includes("No plantings"), "and gone from the old one");

  out = await call("delete_planting", { planting_id: pid }, linked);
  check(out.ok && (out.result as Any).deleted === false && (out.result as Any).needs_confirmation === true, "delete_planting without confirm deletes nothing");
  out = await call("delete_planting", { planting_id: pid, confirm: "yes" }, linked);
  check(!out.ok, "confirm must be the boolean true");
  out = await call("get_crop_stage_advice", { farm: "Lagos" }, linked);
  check(out.ok, "the planting survives until confirmed");
  out = await call("delete_planting", { planting_id: pid, confirm: true }, linked);
  check(out.ok && (out.result as Any).deleted === true, "delete_planting with confirm deletes it");
  out = await call("get_crop_stage_advice", { farm: "Lagos" }, linked);
  check(!out.ok && out.error.includes("No plantings"), "the planting is gone");
  out = await call("delete_planting", { planting_id: pid, confirm: true }, linked);
  check(!out.ok && out.error.includes("could not find"), "deleting it again says it is not there");

  await call("register_planting", { farm: "Lagos", crop: "tomato", planted_on: "2026-07-10" }, linked);
  const lagosId = (await farmsNow()).find((f) => f.name === "Lagos")!.farmer_id as string;
  out = await call("delete_farm", {}, linked);
  check(!out.ok && out.error.includes("Name the farm"), "delete_farm never defaults to the default farm");
  out = await call("delete_farm", { confirm: true }, linked);
  check(!out.ok && out.error.includes("Name the farm"), "even with confirm, a farm must be named");
  out = await call("delete_farm", { farm: "Lagos" }, linked);
  check(out.ok && (out.result as Any).deleted === false && (out.result as Any).plantings === 1, "delete_farm without confirm says what would go");
  check((await farmsNow()).length === 2, "nothing was deleted without confirm");
  out = await call("delete_farm", { farmer_id: abuja.id, confirm: true }, linked);
  check(!out.ok && out.error.includes("does not belong"), "someone else's farm cannot be deleted");
  out = await call("delete_farm", { farm: "Lagos", confirm: true }, linked);
  check(out.ok && (out.result as Any).deleted === true, "delete_farm with confirm deletes the farm");
  check((await farmsNow()).length === 1, "one farm is left");
  check((await store.listPlantings(lagosId)).length === 0, "its plantings were deleted with it");
  out = await call("delete_farm", { farm: "Lagos", confirm: true }, linked);
  check(!out.ok && out.error.includes("no farm named"), "deleting it again says it is not there");
  out = await call("delete_farm", { confirm: true }, demoCtx);
  check(!out.ok, "the demo farmer cannot be deleted anonymously");
  check((await store.getFarmer(abuja.id)) !== null, "and it is still there");

  console.log("\n6. bad input never throws");
  out = await call("get_forecast", "not an object", ctx);
  check(!out.ok, "non-object input is refused");
  out = await call("get_forecast", { place: 5 }, ctx);
  check(!out.ok, "wrong type is refused");
  out = await call("no_such_tool", {}, ctx);
  check(!out.ok, "unknown tool is refused");
  const failing: ToolContext = {
    ...ctx,
    fetchForecast: async () => {
      throw new Error("network down");
    },
  };
  out = await call("get_forecast", { place: "Kano" }, failing);
  check(!out.ok && out.error.includes("try again"), "forecast failure gives a friendly error");

  if (live) {
    console.log("\n7. LIVE: real forecasts and crops today");
    const liveCtx: ToolContext = { store };
    for (const place of ["Kano", "Abuja", "Lagos"]) {
      const f = await runTool("get_forecast", { place }, liveCtx);
      const c = await runTool("get_crops_in_season", { place }, liveCtx);
      console.log(`\n  ${place}`);
      if (f.ok) console.log("   forecast:", (f.result as Any).summary.join(" "));
      else console.log("   forecast error:", f.error);
      if (c.ok) {
        const r = c.result as Any;
        console.log("   rain-fed:", r.rainFed.map((x: Any) => x.crop).join(", ") || "none");
        console.log("   needs irrigation:", r.needsIrrigation.map((x: Any) => x.crop).join(", ") || "none");
      } else console.log("   crops error:", c.error);
    }
  }

  console.log(failures === 0 ? "\nAll tool checks passed." : `\n${failures} check(s) FAILED.`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
