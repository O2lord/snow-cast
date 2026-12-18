// Tool layer: the capabilities Sowcast exposes to the Discord bot (Claude API tool use)
// and to the MCP route. Plain functions plus JSON-schema definitions, no framework imports.
//
// Rules for every tool:
//  - Never guess agronomy. Answers come from the crop calendars and the forecast only.
//  - Errors the farmer can fix throw UserError, which runTool turns into a readable message.
//  - Store, clock and forecast fetcher are injected through ToolContext so tests need no network.

import { getAdvice } from "./advice";
import { getCropsInSeason, getHarvestWindow, listCrops } from "./crops";
import { daysBetween, isValidDate, todayInLagos } from "./dates";
import { UserError } from "./errors";
import {
  addPlanting,
  createFarmer,
  farmLabel,
  getFarmerById,
  listPlantings,
  MAX_FARM_NAME_LENGTH,
  ownerChannel,
  pickFarm,
  resolveCrop,
  sameFarmName,
  type Farmer,
  type FarmerStore,
  type Planting,
} from "./farmers";
import { foldState, stateMatches } from "./gazetteer";
import { nearestLga, type HazardReader, type SnapshotRow } from "./hazard-snapshots";
import { HAZARD_KINDS, LEVEL_RANK, type HazardKind, type HazardLevel } from "./hazards";
import { createBuiltinResolver, explainResolution, type Candidate, type LocationResolver } from "./locations";
import { listPlaceNames } from "./places";
import { getForecast as fetchForecastFromApi, type Forecast } from "./weather";
import { getZone, ZONE_LABELS, type Zone } from "./zones";

export type ToolContext = {
  store: FarmerStore;
  today?: () => string; // YYYY-MM-DD; defaults to today in Nigeria
  fetchForecast?: (lat: number, lon: number) => Promise<Forecast>;
  // Used when no farmer_id is passed, e.g. the demo farmer for the MCP route. Anonymous callers only.
  defaultFarmerId?: string;
  // Set when the MCP caller presented a valid token, or the website user is signed in: their owner ID (their
  // Discord user ID, or "acct_..." for an email-only account, see ownerChannel in lib/farmers.ts). Their farms
  // are the farmer rows of that owner, the same ones the Discord bot uses (a person can have several). A
  // signed-in caller can only reach their own farms (see resolveFarm), and register_farmer saves farms under
  // their owner ID.
  caller?: { ownerId: string };
  // Finds a place from a typed name (the gazetteer and the online geocoder). Left out, only the built-in towns are
  // known and nothing touches the network. The website, the bot and the MCP route pass lib/locations.ts's resolver.
  locations?: LocationResolver;
  // Reads the stored hazard snapshots (lib/hazard-snapshots.ts). Left out, the two hazard tools say they are not set up.
  hazards?: HazardReader;
};

// Hints for MCP clients (Claude, ChatGPT) so they can ask for approval only when a tool writes data.
export type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean; // true when the tool calls an outside service (the weather API)
};

export type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  annotations: ToolAnnotations;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: boolean;
  };
  run: (input: unknown, ctx: ToolContext) => Promise<unknown>;
};

export type ToolOutcome = { ok: true; result: unknown } | { ok: false; error: string };

// ---------- input helpers ----------

type Obj = Record<string, unknown>;

function asObject(input: unknown): Obj {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new UserError("The input must be an object.");
  return input as Obj;
}

function optString(o: Obj, key: string): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new UserError(`"${key}" must be text.`);
  const t = v.trim();
  return t === "" ? undefined : t;
}

function optNumber(o: Obj, key: string): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new UserError(`"${key}" must be a number.`);
  return v;
}

function optBool(o: Obj, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw new UserError(`"${key}" must be true or false.`);
  return v;
}

function optDate(o: Obj, key: string): string | undefined {
  const v = optString(o, key);
  if (v === undefined) return undefined;
  if (!isValidDate(v)) throw new UserError(`"${key}" must look like 2026-05-20 (year-month-day).`);
  return v;
}

function reqString(o: Obj, key: string): string {
  const v = optString(o, key);
  if (v === undefined) throw new UserError(`"${key}" is required.`);
  return v;
}

function today(ctx: ToolContext): string {
  return ctx.today ? ctx.today() : todayInLagos();
}

// Shown in the schema of every tool that acts on one of the person's farms.
const FARM_PROPERTY = {
  type: "string",
  description:
    "Name of one of the user's farms (see list_farms). Leave it out to use their default farm: the one they " +
    "registered or moved most recently.",
};

// Shown in the schema of every tool that takes a place, next to "place".
const PLACE_ID_PROPERTY = {
  type: "string",
  description:
    "A place_id from resolve_location, once the user has confirmed which place they mean. Use it instead of place " +
    "when the name was ambiguous or misspelled.",
};

export function describeFarms(farms: Farmer[]): string {
  if (farms.length === 0) return "You have no farms yet. Register one first.";
  return `Your farms: ${farms.map((f, i) => (i === 0 ? `${farmLabel(f)} (default)` : farmLabel(f))).join(", ")}.`;
}

// Which farm a call is about, or null when none can be told.
//  - A signed-in caller can only reach their own farms. They name one with "farm", or pass the farmer_id of one
//    of theirs; a farmer_id for anyone else's farm is refused, so a leaked or guessed id is useless. With
//    neither, they get their default farm (the most recently registered or moved one).
//  - An anonymous caller (the public demo) passes the farmer_id they were given, or gets the demo farmer.
async function resolveFarm(o: Obj, ctx: ToolContext): Promise<Farmer | null> {
  const given = optString(o, "farmer_id");
  const farmName = optString(o, "farm");

  if (ctx.caller) {
    const farms = await ctx.store.listFarmers(ownerChannel(ctx.caller.ownerId), ctx.caller.ownerId);
    if (given !== undefined) {
      const mine = farms.find((f) => f.id === given);
      if (!mine) {
        throw new UserError(
          `That farmer_id does not belong to your account. Leave it out, or name one of your farms. ${describeFarms(farms)}`,
        );
      }
      if (farmName !== undefined && !sameFarmName(mine.name, farmName)) {
        throw new UserError(`The farmer_id and the farm name "${farmName}" are different farms. Give only one of them.`);
      }
      return mine;
    }
    if (farmName !== undefined) {
      const farm = pickFarm(farms, farmName);
      if (!farm) throw new UserError(`You have no farm named "${farmName}". ${describeFarms(farms)}`);
      return farm;
    }
    return farms[0] ?? null;
  }

  if (farmName !== undefined) {
    throw new UserError("Farm names only work when the connector is linked to your Sowcast account. Use the farmer_id instead.");
  }
  const id = given ?? ctx.defaultFarmerId;
  return id ? getFarmerById(ctx.store, id) : null;
}

// ---------- location ----------

// Catch typos like the wrong year, without blocking real use.
function checkPlantingDate(plantedOn: string, now: string): void {
  const offset = daysBetween(now, plantedOn);
  if (offset < -400) throw new UserError("That planting date is more than a year ago. Please check the date.");
  if (offset > 120) throw new UserError("That planting date is too far ahead. Please check the date.");
}

// Edits and deletes are stricter than reads. An anonymous caller must pass the farmer_id they were given:
// the shared demo farmer is never edited or deleted by someone who just happens to reach the demo.
function requireOwnerHandle(o: Obj, ctx: ToolContext): void {
  if (!ctx.caller && optString(o, "farmer_id") === undefined) {
    throw new UserError("Give the farmer_id of the farm you want to change.");
  }
}

// Find one planting by planting_id among the farms this caller may touch: a signed-in caller's farms (or just
// the one they name), an anonymous caller's own farm.
async function findPlanting(o: Obj, ctx: ToolContext): Promise<{ planting: Planting; farm: Farmer }> {
  const id = reqString(o, "planting_id");
  requireOwnerHandle(o, ctx);
  const named = optString(o, "farm") !== undefined || optString(o, "farmer_id") !== undefined;
  let farms: Farmer[];
  if (ctx.caller && !named) {
    farms = await ctx.store.listFarmers(ownerChannel(ctx.caller.ownerId), ctx.caller.ownerId);
  } else {
    const one = await resolveFarm(o, ctx);
    farms = one ? [one] : [];
  }
  for (const farm of farms) {
    const planting = (await ctx.store.listPlantings(farm.id)).find((p) => p.id === id);
    if (planting) return { planting, farm };
  }
  throw new UserError(
    "I could not find that planting on your farm. get_crop_stage_advice lists the planting_id of each crop.",
  );
}

// Deletes name their target explicitly. Leaving the farm out would mean "the default one", and a guess is not
// good enough for something that cannot be undone.
function requireNamedFarm(o: Obj): void {
  if (optString(o, "farm") === undefined && optString(o, "farmer_id") === undefined) {
    throw new UserError("Name the farm to delete with farm (list_farms shows them). I will not guess which one.");
  }
}

type Where = {
  lat: number;
  lon: number;
  zone: Zone;
  label: string;
  // How the location was found, kept on a farm when it is saved (see Farmer in lib/farmers.ts).
  placeId?: string | null;
  geocodeSource?: Farmer["geocodeSource"];
  geocodeConfidence?: number | null;
};

const builtinLocations = createBuiltinResolver();

function locations(ctx: ToolContext): LocationResolver {
  return ctx.locations ?? builtinLocations;
}

function whereFrom(c: Candidate): Where {
  return {
    lat: c.lat,
    lon: c.lon,
    zone: zoneFor(c.lat, c.lon),
    label: c.label,
    placeId: c.placeId,
    geocodeSource: c.source,
    geocodeConfidence: c.confidence,
  };
}

function zoneFor(lat: number, lon: number): Zone {
  try {
    return getZone(lat, lon);
  } catch (e) {
    throw new UserError(e instanceof Error ? e.message : "That location is not valid.");
  }
}

// Order: explicit lat/lon, then a place name, then the farmer's saved location.
async function resolveWhere(o: Obj, ctx: ToolContext): Promise<Where> {
  const lat = optNumber(o, "lat");
  const lon = optNumber(o, "lon");
  if (lat !== undefined || lon !== undefined) {
    if (lat === undefined || lon === undefined) throw new UserError("Give both lat and lon, or use a place name.");
    return {
      lat,
      lon,
      zone: zoneFor(lat, lon),
      label: `${lat}, ${lon}`,
      placeId: null,
      geocodeSource: "coordinates",
      geocodeConfidence: null,
    };
  }

  // A place the user already confirmed (from resolve_location).
  const placeId = optString(o, "place_id");
  if (placeId) {
    const picked = await locations(ctx).byId(placeId);
    if (!picked) throw new UserError(`I do not know the place_id "${placeId}". resolve_location finds places and gives their place_id.`);
    return whereFrom(picked);
  }

  // A typed name. Only an exact match is used as it is; a near miss or a shared name is sent back to be confirmed.
  const placeName = optString(o, "place");
  if (placeName) {
    const found = await locations(ctx).resolve(placeName);
    if (found.status !== "exact") throw new UserError(explainResolution(placeName, found, { ids: true }));
    return whereFrom(found.candidates[0]);
  }

  const farmer = await resolveFarm(o, ctx);
  if (farmer) return { lat: farmer.lat, lon: farmer.lon, zone: farmer.zone, label: farmLabel(farmer) };

  throw new UserError(
    ctx.caller
      ? "Tell me where: a place name in Nigeria, or lat and lon. Or register a farm first and I will use it."
      : "Tell me where: a place name in Nigeria, lat and lon, or a farmer_id.",
  );
}

async function fetchForecast(ctx: ToolContext, lat: number, lon: number): Promise<Forecast> {
  try {
    return await (ctx.fetchForecast ?? fetchForecastFromApi)(lat, lon);
  } catch (e) {
    console.error("Forecast fetch failed:", e);
    throw new UserError("I could not get the weather forecast right now. Please try again in a few minutes.");
  }
}

// ---------- tools ----------

function forecastSentences(f: Forecast): string[] {
  const out: string[] = [];
  const { heavyRainDays, heatStressDays, drySpell } = f.flags;
  if (heavyRainDays.length) out.push(`Heavy rain expected on ${heavyRainDays.join(", ")}.`);
  if (heatStressDays.length) out.push(`Very hot days expected on ${heatStressDays.join(", ")}.`);
  if (drySpell) out.push(`No significant rain for ${drySpell.days} days starting ${drySpell.startDate}.`);
  if (out.length === 0) out.push("No heavy rain, extreme heat or long dry spell is forecast this week.");
  return out;
}

const getForecastTool: ToolDefinition = {
  name: "get_forecast",
  title: "Get 7-day forecast",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  description:
    "Get the 7-day weather forecast for a place in Nigeria, with flags for heavy rain, heat stress and dry spells. " +
    "Give a place name (e.g. Kano), lat and lon, or use a saved farm: pass its name as farm, or leave everything out " +
    "for the user's default farm (or pass a farmer_id).",
  inputSchema: {
    type: "object",
    properties: {
      place: {
        type: "string",
        description: `A place in Nigeria, with its state if you know it (e.g. "Kuje, FCT"). Towns, LGAs and villages work. e.g. ${listPlaceNames().slice(0, 3).join(", ")}. If it is not an exact match you get candidates back to confirm.`,
      },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const where = await resolveWhere(asObject(input), ctx);
    const forecast = await fetchForecast(ctx, where.lat, where.lon);
    return {
      location: where.label,
      zone: where.zone,
      zoneLabel: ZONE_LABELS[where.zone],
      summary: forecastSentences(forecast),
      flags: forecast.flags,
      days: forecast.days,
      fetchedAt: forecast.fetchedAt,
    };
  },
};

const getCropsInSeasonTool: ToolDefinition = {
  name: "get_crops_in_season",
  title: "What to plant now",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description:
    "List which crops can be sown now (or on a given date) in a place in Nigeria, based on the crop calendars. " +
    "Separates rain-fed crops from dry-season crops that need irrigation or fadama. " +
    "The calendars are drafts not yet reviewed by an agronomist.",
  inputSchema: {
    type: "object",
    properties: {
      place: { type: "string" },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      date: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    const where = await resolveWhere(o, ctx);
    const date = optDate(o, "date") ?? today(ctx);
    const inSeason = getCropsInSeason(where.zone, date);

    const shape = (c: (typeof inSeason)[number]) => ({
      crop: c.crop,
      name: c.displayName,
      window: c.window.label,
      sowBetween: `${c.window.start} to ${c.window.end} (month-day)`,
    });
    const rainFed = inSeason.filter((c) => !c.requiresIrrigation).map(shape);
    const needsIrrigation = inSeason.filter((c) => c.requiresIrrigation).map(shape);

    const notes: string[] = [];
    if (rainFed.length === 0 && needsIrrigation.length > 0) {
      notes.push("No rain-fed crops are in their usual sowing window now. The crops below need irrigation or fadama.");
    }
    if (rainFed.length === 0 && needsIrrigation.length === 0) {
      notes.push("No crop is in its usual sowing window on this date.");
    }
    const notGrownHere = listCrops()
      .filter((c) => c.zones[where.zone].sowingWindows.length === 0)
      .map((c) => c.displayName);
    if (notGrownHere.length) notes.push(`Not usually grown in this zone: ${notGrownHere.join(", ")}.`);
    if (inSeason.some((c) => c.draft)) {
      notes.push("These calendars are a draft and have not been reviewed by an agronomist. Check with your extension agent.");
    }

    return {
      location: where.label,
      zone: where.zone,
      zoneLabel: ZONE_LABELS[where.zone],
      date,
      rainFed,
      needsIrrigation,
      notes,
    };
  },
};

const registerFarmerTool: ToolDefinition = {
  name: "register_farmer",
  title: "Register a farm",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description:
    "Save a farm's location and get back a farmer_id. Call it once per farm, before register_planting or " +
    "saved-crop advice. If the user already has a farmer_id, use that instead of registering again. " +
    "Give a Nigerian town (e.g. Kano) or lat and lon. Tell the user to keep the farmer_id: it is how Sowcast " +
    "finds their farm and crops again, and anyone who has it can see their crop advice. " +
    "If the connector is linked to the user's Sowcast account, the farm is saved to that account instead, " +
    "where the Discord bot sees it too, and no farmer_id needs to be kept. A linked user can have several " +
    "farms: a new name adds another farm, an existing name moves that farm, and no name moves their default " +
    "farm. To ADD a second farm, always give it a name, or the first one is moved instead.",
  inputSchema: {
    type: "object",
    properties: {
      place: {
        type: "string",
        description: `A place in Nigeria, with its state if you know it (e.g. "Kuje, FCT"). Towns, LGAs and villages work. e.g. ${listPlaceNames().slice(0, 3).join(", ")}.`,
      },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
      name: {
        type: "string",
        description: "Name for the farm, e.g. \"Kano farm\". Needed to add a second farm to a linked account.",
      },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    // Registration always needs a location from the caller. Do not fall back to the demo farmer.
    if (
      optString(o, "place") === undefined &&
      optString(o, "place_id") === undefined &&
      optNumber(o, "lat") === undefined &&
      optNumber(o, "lon") === undefined
    ) {
      throw new UserError("Tell me where the farm is: a place name in Nigeria, or lat and lon.");
    }
    const where = await resolveWhere({ place: o.place, place_id: o.place_id, lat: o.lat, lon: o.lon }, ctx);

    // A signed-in caller registers under their owner ID: the farmer the Discord bot uses (for someone with
    // Discord connected), so /plant in Discord and register_planting here touch one farm, and registering
    // again just moves it.
    // An anonymous caller gets a new farmer every time, and the returned farmer_id is the only way back.
    const farmer = await createFarmer(ctx.store, {
      channel: ctx.caller ? ownerChannel(ctx.caller.ownerId) : "mcp",
      externalId: ctx.caller ? ctx.caller.ownerId : globalThis.crypto.randomUUID(),
      name: optString(o, "name") ?? null,
      lat: where.lat,
      lon: where.lon,
      placeId: where.placeId,
      geocodeSource: where.geocodeSource,
      geocodeConfidence: where.geocodeConfidence,
    });
    if (ctx.caller) {
      const label = farmLabel(farmer);
      return {
        farmer_id: farmer.id,
        farm: label,
        farm_count: farmer.farmCount,
        location: where.label,
        zone: farmer.zone,
        zoneLabel: ZONE_LABELS[farmer.zone],
        message:
          `${farmer.created ? "Saved" : "Updated"} the farm "${label}" near ${where.label} (${ZONE_LABELS[farmer.zone]}). ` +
          "It is linked to your Sowcast account, so the website and the Discord bot (once you connect Discord) see the same farm and crops. You do not need to keep an ID. " +
          (farmer.farmCount > 1 ? `You have ${farmer.farmCount} farms now, and "${label}" is your default. ` : "") +
          (!farmer.created && farmer.farmCount > 1 && optString(o, "name") === undefined
            ? "No name was given, so this moved your default farm. To add another farm, register it with a new name."
            : ""),
      };
    }
    return {
      farmer_id: farmer.id,
      location: where.label,
      zone: farmer.zone,
      zoneLabel: ZONE_LABELS[farmer.zone],
      message:
        `Saved your farm near ${where.label} (${ZONE_LABELS[farmer.zone]}). Your farmer_id is ${farmer.id}. ` +
        "Keep it somewhere safe and give it to me in later chats so I can find your crops. Do not share it publicly.",
    };
  },
};

const registerPlantingTool: ToolDefinition = {
  name: "register_planting",
  title: "Record a planting",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description:
    "Record that a farmer planted a crop, so stage advice and alerts can follow it. " +
    "Needs a crop name and the farm: its name as farm, or a farmer_id (from register_farmer). A linked user " +
    "who leaves both out gets their default farm. planted_on defaults to today. " +
    "If irrigated is not given, it is inferred from the sowing window (dry-season windows are irrigated).",
  inputSchema: {
    type: "object",
    properties: {
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      crop: { type: "string", description: `One of: ${listCrops().map((c) => c.crop).join(", ")}.` },
      planted_on: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
      irrigated: { type: "boolean", description: "True if the farmer waters this crop (irrigation or fadama)." },
    },
    required: ["crop"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    const farmer = await resolveFarm(o, ctx);
    if (!farmer) {
      throw new UserError(
        ctx.caller
          ? "You have no farm yet. Register one first with register_farmer."
          : "I need to know which farmer this is. Register first with register_farmer, then pass the farmer_id.",
      );
    }
    const farmerId = farmer.id;

    const crop = resolveCrop(reqString(o, "crop"));
    const now = today(ctx);
    const plantedOn = optDate(o, "planted_on") ?? now;

    // Catch typos like the wrong year, without blocking real use.
    checkPlantingDate(plantedOn, now);

    const matches = getCropsInSeason(farmer.zone, plantedOn).filter((c) => c.crop === crop);
    const warnings: string[] = [];
    if (matches.length === 0) {
      warnings.push(
        `${crop} is not usually sown in your zone on ${plantedOn}. I saved it anyway, but the advice may be less accurate.`,
      );
    }
    const inferredIrrigated = matches.length > 0 && matches.every((m) => m.requiresIrrigation);
    const irrigated = optBool(o, "irrigated") ?? inferredIrrigated;

    const planting = await addPlanting(ctx.store, { farmerId, crop, plantedOn, irrigated });
    return {
      planting,
      farm: farmLabel(farmer),
      zone: farmer.zone,
      harvestWindow: getHarvestWindow(crop, farmer.zone, plantedOn),
      warnings,
      message: `Saved: ${crop} planted on ${plantedOn}${irrigated ? " (irrigated)" : " (rain-fed)"} on ${farmLabel(farmer)}.`,
    };
  },
};

const getCropStageAdviceTool: ToolDefinition = {
  name: "get_crop_stage_advice",
  title: "Crop stage advice",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  description:
    "Get the current growth stage, what to do now, the expected harvest window, and weather-driven warnings for a planted crop. " +
    "Either use saved plantings (name the farm with farm, or pass a farmer_id; a linked user who leaves both out gets " +
    "their default farm; crop narrows it), or pass crop, planted_on and a place or lat/lon directly. " +
    "Never give fertilizer rates or agronomy advice beyond what this tool returns.",
  inputSchema: {
    type: "object",
    properties: {
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      crop: { type: "string" },
      planting_id: { type: "string" },
      planted_on: { type: "string", description: "YYYY-MM-DD. Use with crop and a place for a one-off question." },
      irrigated: { type: "boolean" },
      place: { type: "string" },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    const now = today(ctx);
    const cropInput = optString(o, "crop");
    const plantedOn = optDate(o, "planted_on");

    // One-off question: crop + planting date + place.
    if (plantedOn) {
      if (!cropInput) throw new UserError('"crop" is required with "planted_on".');
      const crop = resolveCrop(cropInput);
      const where = await resolveWhere(o, ctx);
      const forecast = await fetchForecast(ctx, where.lat, where.lon);
      const advice = getAdvice({
        crop,
        zone: where.zone,
        plantedOn,
        today: now,
        forecast,
        irrigated: optBool(o, "irrigated") ?? false,
      });
      return { location: where.label, zone: where.zone, advice: [{ plantedOn, ...advice }] };
    }

    // Saved plantings for a farmer.
    const farmer = await resolveFarm(o, ctx);
    if (!farmer) {
      throw new UserError(
        ctx.caller
          ? "You have no farm yet. Register one first, or give crop, planted_on and a place for a one-off question."
          : "Give a farmer_id, or give crop, planted_on and a place for a one-off question.",
      );
    }
    let plantings = await listPlantings(ctx.store, farmer.id);
    const cropId = cropInput ? resolveCrop(cropInput) : null;
    if (cropId) plantings = plantings.filter((p) => p.crop === cropId);
    const plantingId = optString(o, "planting_id");
    if (plantingId) plantings = plantings.filter((p) => p.id === plantingId);

    if (plantings.length === 0) {
      throw new UserError(
        cropId
          ? `No ${cropId} planting found. Register one first, or tell me the planting date.`
          : "No plantings yet. Register a planting first, or tell me the crop and planting date.",
      );
    }

    const forecast = await fetchForecast(ctx, farmer.lat, farmer.lon);
    return {
      location: farmLabel(farmer),
      zone: farmer.zone,
      advice: plantings.map((p) => ({
        plantingId: p.id,
        plantedOn: p.plantedOn,
        ...getAdvice({
          crop: p.crop,
          zone: farmer.zone,
          plantedOn: p.plantedOn,
          today: now,
          forecast,
          irrigated: p.irrigated,
        }),
      })),
    };
  },
};

const listFarmsTool: ToolDefinition = {
  name: "list_farms",
  title: "List my farms",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description:
    "List the farms saved on the user's account, default farm first, with each farm's zone and how many crops are " +
    "recorded on it. Use it to find out which farms exist before naming one in another tool. Needs the connector " +
    "to be linked to the user's Sowcast account, or a farmer_id for a single farm.",
  inputSchema: {
    type: "object",
    properties: { farmer_id: { type: "string" } },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    let farms: Farmer[];
    if (ctx.caller && optString(o, "farmer_id") === undefined) {
      farms = await ctx.store.listFarmers(ownerChannel(ctx.caller.ownerId), ctx.caller.ownerId);
    } else {
      const one = await resolveFarm(o, ctx);
      if (!one) throw new UserError("I can list farms for a linked Sowcast account, or for a farmer_id.");
      farms = [one];
    }
    const items = await Promise.all(
      farms.map(async (f, i) => ({
        farmer_id: f.id,
        name: farmLabel(f),
        zone: f.zone,
        zoneLabel: ZONE_LABELS[f.zone],
        isDefault: i === 0,
        plantings: (await ctx.store.listPlantings(f.id)).length,
      })),
    );
    return {
      farms: items,
      message: items.length === 0 ? "You have no farms yet. Register one first." : describeFarms(farms),
    };
  },
};

const updateFarmTool: ToolDefinition = {
  name: "update_farm",
  title: "Rename or move a farm",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description:
    "Change a saved farm: give it a new name (new_name), move it to a new place or lat and lon, or both. Name the " +
    "farm with farm (see list_farms), or pass its farmer_id. A linked user who names nothing changes their default " +
    "farm, so ask which one when they have several. Moving a farm makes it the default. Set make_default true to " +
    "make a farm the default without changing it. Crops stay on the farm.",
  inputSchema: {
    type: "object",
    properties: {
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      new_name: { type: "string", description: "The farm's new name." },
      place: { type: "string", description: "A place in Nigeria to move the farm to, with its state if you know it." },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
      make_default: { type: "boolean", description: "True to make this farm the default one, with no other change." },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    requireOwnerHandle(o, ctx);
    const farm = await resolveFarm(o, ctx);
    if (!farm) throw new UserError("You have no farm yet. Register one first with register_farmer.");

    const newName = optString(o, "new_name");
    const moving =
      optString(o, "place") !== undefined ||
      optString(o, "place_id") !== undefined ||
      optNumber(o, "lat") !== undefined ||
      optNumber(o, "lon") !== undefined;
    const makeDefault = optBool(o, "make_default") === true;
    if (newName === undefined && !moving && !makeDefault) {
      throw new UserError("Tell me what to change: new_name, a new place or lat and lon, or make_default.");
    }
    if (newName !== undefined) {
      if (newName.length > MAX_FARM_NAME_LENGTH) {
        throw new UserError(`A farm name can be at most ${MAX_FARM_NAME_LENGTH} characters.`);
      }
      const siblings = await ctx.store.listFarmers(farm.channel, farm.externalId);
      if (siblings.some((f) => f.id !== farm.id && sameFarmName(f.name, newName))) {
        throw new UserError(`You already have a farm named "${newName}". Pick a different name.`);
      }
    }

    let { lat, lon, zone } = farm;
    let origin: Pick<Farmer, "placeId" | "geocodeSource" | "geocodeConfidence"> | Record<string, never> = {};
    if (moving) {
      const where = await resolveWhere({ place: o.place, place_id: o.place_id, lat: o.lat, lon: o.lon }, ctx);
      ({ lat, lon, zone } = where);
      origin = { placeId: where.placeId, geocodeSource: where.geocodeSource, geocodeConfidence: where.geocodeConfidence };
    }
    const saved = await ctx.store.saveFarmer({
      ...farm,
      name: newName ?? farm.name,
      lat,
      lon,
      zone,
      ...origin,
      updatedAt: moving || makeDefault ? new Date().toISOString() : farm.updatedAt,
    });
    const changes = [
      newName !== undefined ? `renamed to "${newName}"` : null,
      moving ? `moved (${ZONE_LABELS[zone]})` : null,
      makeDefault && !moving ? "made your default" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      farmer_id: saved.id,
      farm: farmLabel(saved),
      zone: saved.zone,
      zoneLabel: ZONE_LABELS[saved.zone],
      message: `Farm ${changes}. Its crops stay on it.`,
    };
  },
};

const deleteFarmTool: ToolDefinition = {
  name: "delete_farm",
  title: "Delete a farm",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  description:
    "Permanently delete a saved farm AND all the crops recorded on it. This cannot be undone. Name the farm with " +
    "farm (or pass its farmer_id): it never defaults. Call it first WITHOUT confirm: it deletes nothing and tells you " +
    "what would go. Show that to the user, and only after they clearly say yes call it again with confirm true. " +
    "Never set confirm true on your own.",
  inputSchema: {
    type: "object",
    properties: {
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      confirm: { type: "boolean", description: "True only after the user has confirmed the deletion." },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    requireOwnerHandle(o, ctx);
    requireNamedFarm(o);
    const farm = await resolveFarm(o, ctx);
    if (!farm) throw new UserError("I could not find that farm.");
    const crops = (await ctx.store.listPlantings(farm.id)).length;
    const label = farmLabel(farm);
    const what = `the farm "${label}" and its ${crops === 1 ? "1 crop record" : `${crops} crop records`}`;

    if (optBool(o, "confirm") !== true) {
      return {
        deleted: false,
        needs_confirmation: true,
        farm: label,
        plantings: crops,
        message: `This would permanently delete ${what}. Nothing has been deleted. Ask the user to confirm, then call delete_farm again with confirm true.`,
      };
    }
    await ctx.store.deleteFarmer(farm.id);
    return { deleted: true, farm: label, plantings: crops, message: `Deleted ${what}.` };
  },
};

const updatePlantingTool: ToolDefinition = {
  name: "update_planting",
  title: "Edit a planting",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description:
    "Change a recorded planting: its crop, planting date (planted_on), irrigated flag, or move it to another of the " +
    "user's farms (move_to_farm, linked accounts only). Needs the planting_id, which get_crop_stage_advice returns " +
    "for each crop. Give only the fields to change. A linked user's planting is found on any of their farms; pass " +
    "farm to narrow the search.",
  inputSchema: {
    type: "object",
    properties: {
      planting_id: { type: "string" },
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      crop: { type: "string", description: `One of: ${listCrops().map((c) => c.crop).join(", ")}.` },
      planted_on: { type: "string", description: "YYYY-MM-DD." },
      irrigated: { type: "boolean" },
      move_to_farm: { type: "string", description: "Name of the farm to move this planting to." },
    },
    required: ["planting_id"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    const { planting, farm } = await findPlanting(o, ctx);

    const cropInput = optString(o, "crop");
    const dateInput = optDate(o, "planted_on");
    const irrigatedInput = optBool(o, "irrigated");
    const moveTo = optString(o, "move_to_farm");
    if (cropInput === undefined && dateInput === undefined && irrigatedInput === undefined && moveTo === undefined) {
      throw new UserError("Tell me what to change: crop, planted_on, irrigated or move_to_farm.");
    }

    let target = farm;
    if (moveTo !== undefined) {
      if (!ctx.caller) {
        throw new UserError("Moving a planting to another farm needs the connector to be linked to your Sowcast account.");
      }
      const mine = await ctx.store.listFarmers(ownerChannel(ctx.caller.ownerId), ctx.caller.ownerId);
      const found = pickFarm(mine, moveTo);
      if (!found) throw new UserError(`You have no farm named "${moveTo}". ${describeFarms(mine)}`);
      target = found;
    }

    const crop = cropInput !== undefined ? resolveCrop(cropInput) : planting.crop;
    const plantedOn = dateInput ?? planting.plantedOn;
    if (dateInput !== undefined) checkPlantingDate(plantedOn, today(ctx));
    const irrigated = irrigatedInput ?? planting.irrigated;

    const warnings: string[] = [];
    if (cropInput !== undefined || dateInput !== undefined || moveTo !== undefined) {
      if (getCropsInSeason(target.zone, plantedOn).every((c) => c.crop !== crop)) {
        warnings.push(
          `${crop} is not usually sown in the zone of ${farmLabel(target)} on ${plantedOn}. I saved it anyway, but the advice may be less accurate.`,
        );
      }
    }

    const saved = await ctx.store.updatePlanting({ ...planting, crop, plantedOn, irrigated, farmerId: target.id });
    return {
      planting: saved,
      farm: farmLabel(target),
      zone: target.zone,
      harvestWindow: getHarvestWindow(crop, target.zone, plantedOn),
      warnings,
      message: `Updated: ${crop} planted on ${plantedOn}${irrigated ? " (irrigated)" : " (rain-fed)"} on ${farmLabel(target)}.`,
    };
  },
};

const deletePlantingTool: ToolDefinition = {
  name: "delete_planting",
  title: "Delete a planting",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  description:
    "Permanently delete one recorded planting. This cannot be undone. Needs the planting_id from " +
    "get_crop_stage_advice. Call it first WITHOUT confirm: it deletes nothing and says what would go. Show that to " +
    "the user, and only after they clearly say yes call it again with confirm true. Never set confirm true on your own.",
  inputSchema: {
    type: "object",
    properties: {
      planting_id: { type: "string" },
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
      confirm: { type: "boolean", description: "True only after the user has confirmed the deletion." },
    },
    required: ["planting_id"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const o = asObject(input);
    const { planting, farm } = await findPlanting(o, ctx);
    const what = `the ${planting.crop} planting of ${planting.plantedOn} on ${farmLabel(farm)}`;

    if (optBool(o, "confirm") !== true) {
      return {
        deleted: false,
        needs_confirmation: true,
        planting_id: planting.id,
        message: `This would permanently delete ${what}. Nothing has been deleted. Ask the user to confirm, then call delete_planting again with confirm true.`,
      };
    }
    await ctx.store.deletePlanting(planting.id);
    return { deleted: true, planting_id: planting.id, message: `Deleted ${what}.` };
  },
};

const resolveLocationTool: ToolDefinition = {
  name: "resolve_location",
  title: "Find a place in Nigeria",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  description:
    "Look up a place in Nigeria by name and get candidates with their state, coordinates and zone. Use it when the " +
    "user names somewhere you are not sure of (a village, a misspelling, a name several states share), and to check a " +
    "place before saving a farm there. Write a state after the name to narrow it, like \"Kuje, FCT\". " +
    "status \"exact\" means one place matches the name: say it back to the user (\"Kuje, FCT. Right?\") before you " +
    "rely on it. status \"confirm\" means ask the user which candidate they mean. status \"none\" means nothing close " +
    "was found: ask for the state or a nearby town, or for lat and lon. After the user confirms, pass the candidate's " +
    "place_id to the other tools. Towns, LGAs and wards come from open boundary data; villages come from GeoNames.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: 'The place name, with its state if known, e.g. "Kuje, FCT" or "Kano".' },
    },
    required: ["query"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const query = reqString(asObject(input), "query");
    const found = await locations(ctx).resolve(query);
    const candidates = found.candidates.map((c) => ({
      place_id: c.placeId,
      label: c.label,
      name: c.name,
      state: c.state,
      lga: c.lga,
      kind: c.kind,
      lat: c.lat,
      lon: c.lon,
      zone: c.zone,
      zoneLabel: ZONE_LABELS[c.zone],
      confidence: Math.round(c.confidence * 100) / 100,
      source: c.source,
    }));
    const message =
      found.status === "exact"
        ? `One place matches "${query}": ${found.candidates[0].label}. Check with the user that this is the right one, then use its place_id.`
        : found.status === "confirm"
          ? `"${query}" is not an exact match for one place. Ask the user which of these they mean, then use its place_id.`
          : found.lookupFailed
            ? `I found nothing for "${query}", and the online place lookup could not be reached just now. Try again soon, or ask for lat and lon.`
            : `I found nothing close to "${query}" in Nigeria. Ask for the state or a nearby town, or for lat and lon.`;
    return { query, status: found.status, candidates, message };
  },
};

// ---------- hazard tools (read the snapshots the cron job stores, see lib/hazard-snapshots.ts) ----------

const HAZARD_LABELS: Record<HazardKind, string> = {
  heat: "Heat",
  rain: "Heavy rain",
  dryspell: "No rain forecast (dry spell)",
};

// What every hazard answer must not be mistaken for. Sent with the result so the chat app repeats it to the user.
const HAZARD_CAVEATS = [
  "Levels come from the 7-day weather forecast for the middle of the LGA, not for one field. Rain especially can differ a lot over a few kilometres.",
  "Heat is air temperature only (no humidity or night heat). 'No rain forecast' is not drought: in the dry season a week without rain is normal when nothing is growing.",
  "Hazards describe the weather, not any crop. For what to do about it for a planted crop, use get_crop_stage_advice.",
  "The thresholds are first-pass values that an agronomist has not reviewed yet.",
];

const STALE_AFTER_HOURS = 18; // the job runs about every 6 hours: three missed runs

function dayBefore(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function hazardReader(ctx: ToolContext): HazardReader {
  if (!ctx.hazards) throw new UserError("Hazard readings are not set up on this server yet.");
  return ctx.hazards;
}

function freshness(rows: SnapshotRow[]): { asOf: string; computedAt: string; stale: boolean } {
  const asOf = rows.reduce((m, r) => (r.as_of > m ? r.as_of : m), rows[0].as_of);
  const computedAt = rows.reduce((m, r) => (r.computed_at > m ? r.computed_at : m), rows[0].computed_at);
  const ageHours = (Date.now() - Date.parse(computedAt)) / 3_600_000;
  return { asOf, computedAt, stale: Number.isFinite(ageHours) && ageHours > STALE_AFTER_HOURS };
}

const getHazardRiskTool: ToolDefinition = {
  name: "get_hazard_risk",
  title: "Heat, heavy-rain and dry-spell risk for a place",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  description:
    "Get the weather-hazard levels (none, low, moderate, high) for heat, heavy rain and a no-rain spell for a place in " +
    "Nigeria, from the stored 7-day forecast for the nearest LGA. Give a place name (e.g. Kano), a place_id, lat and lon, " +
    "or use a saved farm (pass its name as farm, or leave everything out for the default farm). The answer says which " +
    "LGA the reading is for and how far its centre is from the place: say that to the user. It is about the weather, " +
    "not a crop: for advice on a planted crop use get_crop_stage_advice. If hasData is false there is no reading yet; " +
    "that is NOT the same as no risk, so say so and offer get_forecast instead.",
  inputSchema: {
    type: "object",
    properties: {
      place: { type: "string", description: 'A place in Nigeria, with its state if you know it (e.g. "Kuje, FCT"). If it is not an exact match you get candidates back to confirm.' },
      place_id: PLACE_ID_PROPERTY,
      lat: { type: "number" },
      lon: { type: "number" },
      farm: FARM_PROPERTY,
      farmer_id: { type: "string" },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const reader = hazardReader(ctx);
    const where = await resolveWhere(asObject(input), ctx);
    const near = nearestLga(await reader.listLgas(), where.lat, where.lon);
    if (!near) throw new UserError("No LGA places are loaded on this server yet, so there is no hazard reading to give.");

    const lga = { name: near.lga.name, state: near.lga.state, distanceKm: Math.round(near.km) };
    const rows = await reader.latest([near.lga.id], dayBefore(today(ctx), 3));
    if (rows.length === 0) {
      return {
        location: where.label,
        readingFor: lga,
        hasData: false,
        message: `There is no recent hazard reading for ${near.lga.name}. That does not mean there is no risk: the readings may not have been refreshed yet. get_forecast gives the forecast for the exact place.`,
      };
    }

    const hazards = HAZARD_KINDS.flatMap((kind) => {
      const r = rows.find((x) => x.kind === kind);
      return r ? [{ kind, label: HAZARD_LABELS[kind], level: r.level, value: r.value, unit: r.unit, dates: r.dates, note: r.note }] : [];
    });
    const overall = hazards.reduce<HazardLevel>((worst, h) => (LEVEL_RANK[h.level] > LEVEL_RANK[worst] ? h.level : worst), "none");
    const fresh = freshness(rows);
    return {
      location: where.label,
      readingFor: lga,
      hasData: true,
      overall,
      hazards,
      forecastStarts: fresh.asOf,
      computedAt: fresh.computedAt,
      stale: fresh.stale,
      ...(fresh.stale ? { staleNote: "These readings are more than 18 hours old: the refresh job may have stopped. Treat them with care." } : {}),
      caveats: HAZARD_CAVEATS,
    };
  },
};

const getRegionalSummaryTool: ToolDefinition = {
  name: "get_regional_summary",
  title: "Hazard summary for a state",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description:
    "Summarise the weather-hazard levels (heat, heavy rain, no-rain spell) across all the LGAs of one Nigerian state: how " +
    "many LGAs are at each level, and which ones are at high. Counts only LGAs that have a recent reading; the answer " +
    "says how many have none. Use it for questions like \"which parts of Kano are at risk this week\". Same limits as " +
    "get_hazard_risk: weather only, not crops, and an LGA with no reading is not an LGA with no risk.",
  inputSchema: {
    type: "object",
    properties: {
      state: { type: "string", description: 'A Nigerian state, e.g. "Kano" or "FCT".' },
    },
    required: ["state"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const reader = hazardReader(ctx);
    const typed = reqString(asObject(input), "state");
    const lgas = await reader.listLgas();

    const states = [...new Set(lgas.map((l) => l.state).filter((s): s is string => !!s))];
    const wanted = foldState(typed);
    const exact = states.filter((s) => foldState(s) === wanted);
    const matches = exact.length > 0 ? exact : states.filter((s) => stateMatches(typed, s));
    if (matches.length === 0) throw new UserError(`I do not know a Nigerian state called "${typed}". Use the state's usual name, like Kano or FCT.`);
    if (matches.length > 1) throw new UserError(`"${typed}" could be ${matches.join(" or ")}. Which state do you mean?`);
    const state = matches[0];

    const inState = lgas.filter((l) => l.state === state);
    const rows = await reader.latest(
      inState.map((l) => l.id),
      dayBefore(today(ctx), 3),
    );
    if (rows.length === 0) {
      return {
        state,
        lgasInState: inState.length,
        lgasWithData: 0,
        hasData: false,
        message: `There are no recent hazard readings for ${state}. That does not mean there is no risk: the readings may not have been refreshed yet.`,
      };
    }

    const nameOf = new Map(inState.map((l) => [l.id, l.name]));
    const withData = new Set(rows.map((r) => r.place_id));
    const byKind = HAZARD_KINDS.map((kind) => {
      const ofKind = rows.filter((r) => r.kind === kind);
      const counts: Record<HazardLevel, number> = { none: 0, low: 0, moderate: 0, high: 0 };
      for (const r of ofKind) counts[r.level]++;
      const high = ofKind
        .filter((r) => r.level === "high")
        .sort((a, b) => b.value - a.value)
        .slice(0, 10)
        .map((r) => ({ lga: nameOf.get(r.place_id) ?? "?", value: r.value, unit: r.unit, dates: r.dates }));
      return { kind, label: HAZARD_LABELS[kind], lgasGraded: ofKind.length, counts, highest: high };
    });

    const fresh = freshness(rows);
    return {
      state,
      lgasInState: inState.length,
      lgasWithData: withData.size,
      lgasWithoutData: inState.length - withData.size,
      hasData: true,
      hazards: byKind,
      forecastStarts: fresh.asOf,
      computedAt: fresh.computedAt,
      stale: fresh.stale,
      ...(fresh.stale ? { staleNote: "These readings are more than 18 hours old: the refresh job may have stopped. Treat them with care." } : {}),
      caveats: HAZARD_CAVEATS,
    };
  },
};

export const TOOLS: ToolDefinition[] = [
  resolveLocationTool,
  getForecastTool,
  getCropsInSeasonTool,
  registerFarmerTool,
  registerPlantingTool,
  getCropStageAdviceTool,
  listFarmsTool,
  updateFarmTool,
  deleteFarmTool,
  updatePlantingTool,
  deletePlantingTool,
  getHazardRiskTool,
  getRegionalSummaryTool,
];

// Run a tool by name. Never throws: the caller (bot or MCP route) gets a result or a readable error.
export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, error: `Unknown tool "${name}".` };
  try {
    return { ok: true, result: await tool.run(input, ctx) };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(`Tool ${name} failed:`, e);
    return { ok: false, error: "Something went wrong on our side. Please try again." };
  }
}

// Shape expected by the Anthropic Messages API `tools` parameter.
export function toAnthropicTools() {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}
