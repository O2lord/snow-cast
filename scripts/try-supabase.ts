// Checks the Supabase store against your real project, then deletes everything it created.
//   npx tsx scripts/try-supabase.ts
//
// Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env.local or .env, and supabase/schema.sql
// already run in the SQL Editor. Not part of `npm test`, because it needs the network and keys.

import { existsSync } from "node:fs";
import { addPlanting, createFarmer, listPlantings } from "../lib/farmers";
import { createSupabaseStore, createStoreFromEnv } from "../lib/supabase-store";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file); // does not overwrite values already set
}

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

async function main() {
  const url = process.env.SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_SERVICE_KEY ?? "";

  console.log("\n0. Settings");
  check(url.startsWith("https://") && url.includes(".supabase.co"), "SUPABASE_URL looks like https://xxxx.supabase.co");
  check(!url.includes("/rest/v1"), "SUPABASE_URL has no /rest/v1 on the end (it still works, but tidy it)");
  check(key.length > 20, "SUPABASE_SERVICE_KEY is set");
  check(!key.startsWith("sb_publishable_"), "key is the secret key, not the publishable one");
  check(createStoreFromEnv().kind === "supabase", "createStoreFromEnv picks Supabase");
  if (!url || !key) {
    console.log("\nAdd the two values to .env.local or .env and run again.");
    process.exit(1);
  }

  const store = createSupabaseStore({ url, key });
  const externalId = `selftest-${Date.now()}`;
  let farmerId: string | null = null;

  try {
    console.log("\n1. Farmers");
    const kano = await createFarmer(store, { channel: "demo", externalId, name: "Test Farmer", lat: 12.0, lon: 8.52 });
    farmerId = kano.id;
    check(kano.created, "new farmer is created");
    check(kano.zone === "north", "Kano farmer is in the north zone");

    const found = await store.findFarmer("demo", externalId);
    check(found?.id === kano.id, "farmer is found by channel and external ID");

    const moved = await createFarmer(store, { channel: "demo", externalId, lat: 6.52, lon: 3.38 });
    check(!moved.created && moved.id === kano.id, "registering again updates, not duplicates");
    const reread = await store.getFarmer(kano.id);
    check(reread?.zone === "south" && reread?.name === "Test Farmer", "update saved new location and kept the name");

    console.log("\n2. Plantings");
    await addPlanting(store, { farmerId: kano.id, crop: "Maize", plantedOn: "2026-06-01", irrigated: false });
    await addPlanting(store, { farmerId: kano.id, crop: "tomato", plantedOn: "2026-11-20", irrigated: true });
    const list = await listPlantings(store, kano.id);
    check(list.length === 2, "two plantings are saved");
    check(list[0]?.crop === "maize" && list[0]?.plantedOn === "2026-06-01", "crop name normalised and date kept");
    check(list[1]?.irrigated === true, "irrigated flag is kept");
    check(list[0]!.plantedOn <= list[1]!.plantedOn, "plantings come back oldest first");

    console.log("\n3. Missing data");
    check((await store.getFarmer("00000000-0000-0000-0000-000000000000")) === null, "unknown farmer returns null");
    check((await store.findFarmer("demo", "no-such-farmer")) === null, "unknown external ID returns null");
  } catch (e) {
    failures++;
    console.error("\n  FAIL: unexpected error");
    console.error("  " + (e instanceof Error ? e.message : String(e)));
    const msg = String(e);
    if (msg.includes("(404)") || msg.includes("PGRST205") || msg.includes("does not exist")) {
      console.error("  Hint: the tables are missing. Run supabase/schema.sql in the SQL Editor.");
    } else if (msg.includes("42501")) {
      console.error("  Hint: the key works but the tables have no grants. Run the GRANT lines at the end of supabase/schema.sql.");
    } else if (msg.includes("(401)") || msg.includes("(403)")) {
      console.error("  Hint: the key was rejected. Use the secret key (sb_secret_...) or the legacy service_role key.");
    }
  } finally {
    if (farmerId) {
      // Deleting the farmer also deletes their plantings (on delete cascade).
      const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
      const base = url.replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
      const res = await fetch(`${base}/rest/v1/farmers?id=eq.${farmerId}`, { method: "DELETE", headers: auth });
      console.log(`\n  cleanup: test farmer ${res.ok ? "deleted" : `NOT deleted (${res.status}), remove it in the Table Editor`}`);
    }
  }

  console.log(failures === 0 ? "\nAll Supabase checks passed.\n" : `\n${failures} Supabase check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
