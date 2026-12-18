// Slash command handlers for the Discord bot.
// No discord.js imports here: a handler takes plain options and returns text, so
// scripts/try-bot.ts can check every command without a Discord login or network.

import { UserError } from "../lib/errors";
import { createFarmer, farmLabel, pickFarm, resolveCrop, type Farmer, type FarmerStore, type Planting } from "../lib/farmers";
import { formatToolResult } from "../lib/format";
import { createBuiltinResolver, explainResolution, type LocationResolver } from "../lib/locations";
import { describeFarms, runTool, type ToolContext } from "../lib/tools";
import { ZONE_LABELS } from "../lib/zones";

export type OptionValue = string | number | boolean | undefined;

export type CommandInput = {
  name: string;
  options: Record<string, OptionValue>;
};

export type CommandContext = {
  userId: string; // the Discord user ID, which maps to a farmer
  store: FarmerStore;
  today?: ToolContext["today"];
  fetchForecast?: ToolContext["fetchForecast"];
  locations?: LocationResolver; // finds places by name; left out, only the built-in towns are known
};

const builtinLocations = createBuiltinResolver();

function optStr(v: OptionValue): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function optNum(v: OptionValue): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

// The bot acts as the signed-in Discord user: the tools then only reach this person's own farms, and can
// move a planting from one of their farms to another.
function toolContext(ctx: CommandContext): ToolContext {
  return { store: ctx.store, today: ctx.today, fetchForecast: ctx.fetchForecast, locations: ctx.locations, caller: { ownerId: ctx.userId } };
}

// The farm a command is about: the one named in the `farm` option, or the person's default farm
// (the one they registered or moved most recently).
async function requireFarmer(ctx: CommandContext, farmName?: string): Promise<Farmer> {
  const farms = await ctx.store.listFarmers("discord", ctx.userId);
  if (farms.length === 0) throw new UserError("I do not know you yet. Use /register first and tell me where your farm is.");
  const farm = pickFarm(farms, farmName);
  if (!farm) throw new UserError(`You have no farm named "${farmName}". ${describeFarms(farms)}`);
  return farm;
}

// Run a tool and turn the outcome into a chat message.
async function toolReply(name: string, input: Record<string, unknown>, ctx: CommandContext): Promise<string> {
  const outcome = await runTool(name, input, toolContext(ctx));
  return outcome.ok ? formatToolResult(name, outcome.result) : `⚠️ ${outcome.error}`;
}

async function register(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const lat = optNum(o.lat);
  const lon = optNum(o.lon);
  const placeName = optStr(o.place);
  let where: {
    lat: number;
    lon: number;
    label: string | null;
    origin: Pick<Farmer, "placeId" | "geocodeSource" | "geocodeConfidence">;
  };

  if (lat !== undefined || lon !== undefined) {
    if (lat === undefined || lon === undefined) throw new UserError("Give both lat and lon, or use a place name.");
    where = { lat, lon, label: null, origin: { placeId: null, geocodeSource: "coordinates", geocodeConfidence: null } };
  } else if (placeName) {
    // Only an exact match is used as it is. A near miss ("Kujee") or a name several states share comes back as a
    // question, and saying it again with the state ("Kuje, FCT") is the confirmation.
    const found = await (ctx.locations ?? builtinLocations).resolve(placeName);
    if (found.status !== "exact") throw new UserError(explainResolution(placeName, found));
    const place = found.candidates[0];
    where = {
      lat: place.lat,
      lon: place.lon,
      label: place.name,
      origin: { placeId: place.placeId, geocodeSource: place.source, geocodeConfidence: place.confidence },
    };
  } else {
    throw new UserError("Tell me where your farm is: a place name like Kano, or lat and lon.");
  }

  const givenName = optStr(o.name);
  const farmer = await createFarmer(ctx.store, {
    channel: "discord",
    externalId: ctx.userId,
    // A place name doubles as the farm's name, so /register place:Abuja adds a farm called Abuja instead of
    // moving the farm you already have. With only lat and lon and no name, your default farm is moved.
    name: givenName ?? where.label,
    lat: where.lat,
    lon: where.lon,
    ...where.origin,
  });
  const label = farmLabel(farmer);
  const verb = farmer.created ? "Added farm" : "Updated farm";
  const lines = [`✅ ${verb}: ${label}, ${ZONE_LABELS[farmer.zone]}.`];
  if (farmer.farmCount > 1) {
    lines.push(
      `You have ${farmer.farmCount} farms, and ${label} is now your default. See them with /farms. ` +
        "Use the farm option on /plant, /forecast and /mycrops to pick another one.",
    );
    if (!farmer.created && !givenName && where.label === null) {
      lines.push("No name was given, so I moved your default farm. To add another farm, register it with a name.");
    }
  } else {
    lines.push("Next: /plant to record a crop, /forecast for the weather, /mycrops for advice.");
  }
  return lines.join("\n");
}

async function plant(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const farmer = await requireFarmer(ctx, optStr(o.farm));
  return toolReply(
    "register_planting",
    { farmer_id: farmer.id, crop: optStr(o.crop), planted_on: optStr(o.date), irrigated: typeof o.irrigated === "boolean" ? o.irrigated : undefined },
    ctx,
  );
}

async function forecast(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const place = optStr(o.place);
  if (place) return toolReply("get_forecast", { place }, ctx);
  const farmer = await requireFarmer(ctx, optStr(o.farm));
  return toolReply("get_forecast", { farmer_id: farmer.id }, ctx);
}

async function myCrops(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const farmer = await requireFarmer(ctx, optStr(o.farm));
  return toolReply("get_crop_stage_advice", { farmer_id: farmer.id }, ctx);
}

// Find the one planting a command is about: a crop on a farm (the default farm unless `farm` is given), and
// its date when the farm has several of that crop. Discord users never see planting ids, so this stands in.
async function findCrop(o: CommandInput["options"], ctx: CommandContext): Promise<{ farmer: Farmer; planting: Planting }> {
  const cropName = optStr(o.crop);
  if (!cropName) throw new UserError("Tell me which crop.");
  const crop = resolveCrop(cropName);
  const farmer = await requireFarmer(ctx, optStr(o.farm));
  const date = optStr(o.planted_on);
  let list = (await ctx.store.listPlantings(farmer.id)).filter((p) => p.crop === crop);
  if (date) list = list.filter((p) => p.plantedOn === date);
  if (list.length === 0) {
    throw new UserError(`I found no ${crop} planting${date ? ` from ${date}` : ""} on ${farmLabel(farmer)}. Try /mycrops, or name another farm.`);
  }
  if (list.length > 1 && !date) {
    throw new UserError(
      `You have ${list.length} ${crop} plantings on ${farmLabel(farmer)}, planted on ${list.map((p) => p.plantedOn).join(", ")}. Add planted_on to say which one.`,
    );
  }
  return { farmer, planting: list[0] };
}

async function editFarm(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const newName = optStr(o.new_name);
  const place = optStr(o.place);
  if (newName === undefined && place === undefined && optNum(o.lat) === undefined && optNum(o.lon) === undefined) {
    throw new UserError("Tell me what to change: new_name, or a new place or lat and lon.");
  }
  const farmer = await requireFarmer(ctx, optStr(o.farm));
  return toolReply(
    "update_farm",
    { farmer_id: farmer.id, new_name: newName, place, lat: optNum(o.lat), lon: optNum(o.lon) },
    ctx,
  );
}

async function deleteFarm(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const name = optStr(o.farm);
  if (!name) throw new UserError("Name the farm to delete with the farm option. /farms lists them.");
  const farmer = await requireFarmer(ctx, name);
  if (o.confirm !== true) {
    const crops = (await ctx.store.listPlantings(farmer.id)).length;
    return (
      `⚠️ This would permanently delete the farm "${farmLabel(farmer)}" and its ${crops === 1 ? "1 crop record" : `${crops} crop records`}. ` +
      `Nothing was deleted. To go ahead, run /deletefarm farm:${farmLabel(farmer)} confirm:True.`
    );
  }
  return toolReply("delete_farm", { farmer_id: farmer.id, confirm: true }, ctx);
}

async function editCrop(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const newCrop = optStr(o.new_crop);
  const newDate = optStr(o.new_date);
  const moveTo = optStr(o.move_to);
  const irrigated = typeof o.irrigated === "boolean" ? o.irrigated : undefined;
  if (newCrop === undefined && newDate === undefined && moveTo === undefined && irrigated === undefined) {
    throw new UserError("Tell me what to change: new_crop, new_date, irrigated, or move_to (another of your farms).");
  }
  const { farmer, planting } = await findCrop(o, ctx);
  return toolReply(
    "update_planting",
    { planting_id: planting.id, farmer_id: farmer.id, crop: newCrop, planted_on: newDate, irrigated, move_to_farm: moveTo },
    ctx,
  );
}

async function deleteCrop(o: CommandInput["options"], ctx: CommandContext): Promise<string> {
  const { farmer, planting } = await findCrop(o, ctx);
  if (o.confirm !== true) {
    return (
      `⚠️ This would permanently delete the ${planting.crop} planting of ${planting.plantedOn} on ${farmLabel(farmer)}. ` +
      `Nothing was deleted. To go ahead, run the same /deletecrop command again with confirm:True.`
    );
  }
  return toolReply("delete_planting", { planting_id: planting.id, farmer_id: farmer.id, confirm: true }, ctx);
}

async function farms(ctx: CommandContext): Promise<string> {
  const list = await ctx.store.listFarmers("discord", ctx.userId);
  if (list.length === 0) throw new UserError("You have no farms yet. Use /register to add one.");
  const counts = await Promise.all(list.map(async (f) => (await ctx.store.listPlantings(f.id)).length));
  const result = {
    farms: list.map((f, i) => ({
      name: farmLabel(f),
      zoneLabel: ZONE_LABELS[f.zone],
      isDefault: i === 0,
      plantings: counts[i],
    })),
    message: describeFarms(list),
  };
  return formatToolResult("list_farms", result);
}

// Never throws: the caller always gets a message to send back.
export async function runCommand(input: CommandInput, ctx: CommandContext): Promise<string> {
  try {
    switch (input.name) {
      case "register":
        return await register(input.options, ctx);
      case "plant":
        return await plant(input.options, ctx);
      case "forecast":
        return await forecast(input.options, ctx);
      case "mycrops":
        return await myCrops(input.options, ctx);
      case "farms":
        return await farms(ctx);
      case "editfarm":
        return await editFarm(input.options, ctx);
      case "deletefarm":
        return await deleteFarm(input.options, ctx);
      case "editcrop":
        return await editCrop(input.options, ctx);
      case "deletecrop":
        return await deleteCrop(input.options, ctx);
      default:
        return `⚠️ I do not know the command /${input.name}.`;
    }
  } catch (e) {
    if (e instanceof UserError) return `⚠️ ${e.message}`;
    console.error(`Command /${input.name} failed:`, e);
    return "⚠️ Something went wrong on our side. Please try again.";
  }
}
