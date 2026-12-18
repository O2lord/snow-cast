// Farmers and their plantings.
//
// A "farmer" row is one FARM. One person (a channel + external ID, e.g. a Discord user) can have several
// farms, told apart by name. The farm they registered or updated most recently is their default, so
// commands that do not name a farm act on it.
//
// All logic goes through a FarmerStore, so the storage can be swapped without touching the
// tools, the bot or the alert job. createMemoryStore() is for tests and the first demo.
// A Supabase-backed store (see supabase/schema.sql) implements the same interface.

import { getCalendar, listCrops } from "./crops";
import { isValidDate } from "./dates";
import { UserError } from "./errors";
import { getZone, type Zone } from "./zones";

export type Channel = "discord" | "web" | "mcp" | "demo";

// Who owns a person's farms and Claude/ChatGPT connections: an "owner ID". For someone with a Discord account
// connected it is their Discord user ID, so the bot, the website and chat apps all see the same farms. Someone
// who signed up with email only gets "acct_<account id>" until they connect Discord (see lib/auth/accounts.ts).
export function ownerChannel(ownerId: string): Channel {
  return /^\d+$/.test(ownerId) ? "discord" : "web";
}

// Limits that keep one account from creating farms without end.
export const MAX_FARMS_PER_USER = 10;
export const MAX_FARM_NAME_LENGTH = 60;

export type Farmer = {
  id: string;
  channel: Channel;
  externalId: string; // e.g. the Discord user ID
  name: string | null; // the farm's name, e.g. "Kano". Unique per person, ignoring capital letters.
  lat: number;
  lon: number;
  zone: Zone;
  // Where the location came from, when it was found by name (see lib/locations.ts). All three are absent on a farm that
  // was saved before Phase 2, or by a caller that does not say.
  placeId?: string | null; // a gazetteer id, "builtin:<town>" or "om:<GeoNames id>"; null when coordinates were given
  geocodeSource?: "builtin" | "gazetteer" | "open-meteo" | "coordinates" | null;
  geocodeConfidence?: number | null; // 0 to 1
  createdAt: string;
  updatedAt: string; // when the farm was last registered or moved: the newest one is the default
};

export type Planting = {
  id: string;
  farmerId: string;
  crop: string; // canonical crop id, e.g. "maize"
  plantedOn: string; // YYYY-MM-DD
  irrigated: boolean;
  createdAt: string;
};

export interface FarmerStore {
  saveFarmer(farmer: Farmer): Promise<Farmer>; // insert or update by id
  getFarmer(id: string): Promise<Farmer | null>;
  // Every farm a person has, the default (most recently updated) first.
  listFarmers(channel: Channel, externalId: string): Promise<Farmer[]>;
  // One farm by name (ignoring capital letters), or the default farm when no name is given.
  findFarmer(channel: Channel, externalId: string, name?: string): Promise<Farmer | null>;
  insertPlanting(planting: Planting): Promise<Planting>;
  listPlantings(farmerId: string): Promise<Planting[]>;
  // Replace a planting's crop, date, irrigation or farm (by id). Throws if it does not exist.
  updatePlanting(planting: Planting): Promise<Planting>;
  // Both deletes return whether anything was removed. Deleting a farm also removes its plantings.
  deletePlanting(id: string): Promise<boolean>;
  deleteFarmer(id: string): Promise<boolean>;
  // Hand every farm of one person to another (used when two accounts are joined). Returns how many moved.
  // Throws FarmNameClashError if the new owner already has a farm with the same name.
  reassignFarmers(from: { channel: Channel; externalId: string }, to: { channel: Channel; externalId: string }): Promise<number>;
}

export class FarmNameClashError extends Error {
  constructor() {
    super("farm name clash");
    this.name = "FarmNameClashError";
  }
}

export function sameFarmName(a: string | null, b: string | null): boolean {
  return (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
}

// Pick from a list that is already sorted default-first. No name means the default farm.
export function pickFarm(farms: Farmer[], name?: string): Farmer | null {
  if (name === undefined) return farms[0] ?? null;
  return farms.find((f) => sameFarmName(f.name, name)) ?? null;
}

export function farmLabel(farm: Farmer): string {
  return farm.name ?? "your farm";
}

// Newest first. Same-instant ties fall back to creation time so the order is always the same.
function newestFirst(a: Farmer, b: Farmer): number {
  return b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt);
}

export function sortFarms(farms: Farmer[]): Farmer[] {
  return [...farms].sort(newestFirst);
}

export function createMemoryStore(): FarmerStore {
  const farmers = new Map<string, Farmer>();
  const plantings: Planting[] = [];
  // Timestamps only have millisecond precision, so two farms saved in the same millisecond tie. The save
  // order breaks the tie (the farm saved last is the newest), as a database's finer timestamps would.
  const saveOrder = new Map<string, number>();
  let saves = 0;
  const store: FarmerStore = {
    async saveFarmer(farmer) {
      farmers.set(farmer.id, { ...farmer });
      saveOrder.set(farmer.id, ++saves);
      return { ...farmer };
    },
    async getFarmer(id) {
      const f = farmers.get(id);
      return f ? { ...f } : null;
    },
    async listFarmers(channel, externalId) {
      const mine = [...farmers.values()].filter((f) => f.channel === channel && f.externalId === externalId);
      return mine
        .sort((a, b) => newestFirst(a, b) || (saveOrder.get(b.id) ?? 0) - (saveOrder.get(a.id) ?? 0))
        .map((f) => ({ ...f }));
    },
    async findFarmer(channel, externalId, name) {
      return pickFarm(await store.listFarmers(channel, externalId), name);
    },
    async insertPlanting(planting) {
      plantings.push({ ...planting });
      return { ...planting };
    },
    async updatePlanting(planting) {
      const i = plantings.findIndex((p) => p.id === planting.id);
      if (i === -1) throw new Error(`Planting ${planting.id} does not exist.`);
      plantings[i] = { ...planting };
      return { ...planting };
    },
    async deletePlanting(id) {
      const i = plantings.findIndex((p) => p.id === id);
      if (i === -1) return false;
      plantings.splice(i, 1);
      return true;
    },
    async deleteFarmer(id) {
      if (!farmers.delete(id)) return false;
      saveOrder.delete(id);
      for (let i = plantings.length - 1; i >= 0; i--) if (plantings[i].farmerId === id) plantings.splice(i, 1);
      return true;
    },
    async reassignFarmers(from, to) {
      const moving = [...farmers.values()].filter((f) => f.channel === from.channel && f.externalId === from.externalId);
      const theirs = [...farmers.values()].filter((f) => f.channel === to.channel && f.externalId === to.externalId);
      if (moving.some((m) => theirs.some((t) => sameFarmName(t.name, m.name)))) throw new FarmNameClashError();
      for (const f of moving) farmers.set(f.id, { ...f, channel: to.channel, externalId: to.externalId });
      return moving.length;
    },
    async listPlantings(farmerId) {
      return plantings
        .filter((p) => p.farmerId === farmerId)
        .sort((a, b) => a.plantedOn.localeCompare(b.plantedOn))
        .map((p) => ({ ...p }));
    },
  };
  return store;
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

// Register a farm.
//  - With a name: that farm is updated if the person already has one with that name (ignoring capital
//    letters), otherwise a new farm is added.
//  - Without a name: the person's default farm is updated, or the first farm is created.
// Either way the farm becomes the default. `farmCount` is how many farms the person has afterwards.
export async function createFarmer(
  store: FarmerStore,
  input: {
    channel: Channel;
    externalId: string;
    name?: string | null;
    lat: number;
    lon: number;
    // How the location was found. Leave all three out when the caller does not know (they are then not touched).
    placeId?: string | null;
    geocodeSource?: Farmer["geocodeSource"];
    geocodeConfidence?: number | null;
  },
): Promise<Farmer & { created: boolean; farmCount: number }> {
  const externalId = input.externalId.trim();
  if (!externalId) throw new UserError("A farmer needs an ID from the channel they use.");

  const name = input.name?.trim() || null;
  if (name && name.length > MAX_FARM_NAME_LENGTH) {
    throw new UserError(`A farm name can be at most ${MAX_FARM_NAME_LENGTH} characters.`);
  }

  let zone: Zone;
  try {
    zone = getZone(input.lat, input.lon); // throws if outside Nigeria or not numbers
  } catch (e) {
    throw new UserError(e instanceof Error ? e.message : "That location is not valid.");
  }

  const farms = await store.listFarmers(input.channel, externalId);
  const existing = name ? pickFarm(farms, name) : pickFarm(farms);
  if (!existing && farms.length >= MAX_FARMS_PER_USER) {
    throw new UserError(
      `You already have ${MAX_FARMS_PER_USER} farms, the most one account may have. Update one of them by using its name.`,
    );
  }

  const now = new Date().toISOString();
  const farmer: Farmer = {
    id: existing?.id ?? newId(),
    channel: input.channel,
    externalId,
    name: name ?? existing?.name ?? null,
    lat: input.lat,
    lon: input.lon,
    zone,
    // A new location replaces the old one's origin. With nothing said, a farm that did not move keeps its origin, and
    // one that moved loses it (it no longer describes where the farm is).
    ...(input.geocodeSource !== undefined
      ? { placeId: input.placeId ?? null, geocodeSource: input.geocodeSource, geocodeConfidence: input.geocodeConfidence ?? null }
      : existing?.geocodeSource === undefined
        ? {}
        : existing.lat === input.lat && existing.lon === input.lon
          ? { placeId: existing.placeId, geocodeSource: existing.geocodeSource, geocodeConfidence: existing.geocodeConfidence }
          : { placeId: null, geocodeSource: null, geocodeConfidence: null }),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await store.saveFarmer(farmer);
  return { ...farmer, created: existing === null, farmCount: existing ? farms.length : farms.length + 1 };
}

export async function getFarmerById(store: FarmerStore, id: string): Promise<Farmer> {
  const farmer = await store.getFarmer(id);
  if (!farmer) throw new UserError("I could not find that farmer. Register first.");
  return farmer;
}

// Resolve a crop name to its canonical id, or explain which crops are supported.
export function resolveCrop(name: string): string {
  const cal = getCalendar(name);
  if (!cal) {
    const known = listCrops()
      .map((c) => c.crop)
      .join(", ");
    throw new UserError(`I do not have a calendar for "${name}" yet. Supported crops: ${known}.`);
  }
  return cal.crop;
}

export async function addPlanting(
  store: FarmerStore,
  input: { farmerId: string; crop: string; plantedOn: string; irrigated: boolean },
): Promise<Planting> {
  await getFarmerById(store, input.farmerId);
  const crop = resolveCrop(input.crop);
  if (!isValidDate(input.plantedOn)) {
    throw new UserError("The planting date must look like 2026-05-20 (year-month-day).");
  }
  return store.insertPlanting({
    id: newId(),
    farmerId: input.farmerId,
    crop,
    plantedOn: input.plantedOn,
    irrigated: input.irrigated,
    createdAt: new Date().toISOString(),
  });
}

export async function listPlantings(store: FarmerStore, farmerId: string): Promise<Planting[]> {
  await getFarmerById(store, farmerId);
  return store.listPlantings(farmerId);
}
