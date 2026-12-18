// Exercises the slash command handlers in bot/commands.ts with an in-memory store and a fake
// forecast. No Discord login and no network needed:
//   npx tsx scripts/try-bot.ts

import { runCommand, type CommandContext, type CommandInput } from "../bot/commands";
import { createMemoryStore } from "../lib/farmers";
import { DISCORD_MESSAGE_LIMIT, splitMessage } from "../lib/format";
import { deriveFlags, type DailyForecast, type Forecast } from "../lib/weather";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

function fakeForecast(startDate: string, rain: number[]): Forecast {
  const days: DailyForecast[] = rain.map((rainMm, i) => {
    const d = new Date(`${startDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), tempMaxC: 31, tempMinC: 22, rainMm, rainProbabilityPct: rainMm > 0 ? 70 : 5 };
  });
  return { lat: 0, lon: 0, timezone: "Africa/Lagos", fetchedAt: "test", days, flags: deriveFlags(days) };
}

async function main() {
  const store = createMemoryStore();
  const base: Omit<CommandContext, "userId"> = {
    store,
    today: () => "2026-11-30",
    fetchForecast: async () => fakeForecast("2026-11-30", [0, 0, 0, 0, 0, 0, 0]),
  };
  const asUser = (userId: string) => (name: string, options: CommandInput["options"] = {}) =>
    runCommand({ name, options }, { ...base, userId });
  // Discord user IDs are numeric. ownerChannel (lib/farmers.ts) treats anything else as an email-account owner,
  // so test users need numeric IDs or the bot and tool paths would look in different channels.
  const ada = asUser("1000000001");

  console.log("\n1. Before registering");
  check((await ada("mycrops")).includes("/register"), "/mycrops asks to register first");
  check((await ada("plant", { crop: "maize" })).includes("/register"), "/plant asks to register first");
  check((await ada("forecast")).includes("/register"), "/forecast with no place asks to register");

  console.log("\n2. /forecast by place works without registering");
  const f = await ada("forecast", { place: "Kano" });
  check(f.includes("**Forecast for Kano**"), "forecast for Kano is formatted");
  check(f.includes("No significant rain for 7 days"), "dry week is flagged");

  console.log("\n3. /register");
  check((await ada("register")).startsWith("⚠️"), "no place or lat/lon is refused");
  check((await ada("register", { place: "Narnia" })).includes("Known places"), "unknown place lists known places");
  check((await ada("register", { lat: 51.5 })).includes("both lat and lon"), "lat without lon is refused");
  check((await ada("register", { lat: 51.5, lon: -0.1 })).startsWith("⚠️"), "location outside Nigeria is refused");
  const reg = await ada("register", { place: "Kano" });
  check(reg.startsWith("✅") && reg.includes("Added farm: Kano"), "register with a place adds a farm named after it");
  const again = await ada("register", { place: "Abuja" });
  check(again.includes("Added farm: Abuja") && again.includes("2 farms"), "a different place adds a second farm, it does not overwrite the first");
  const kanoAgain = await ada("register", { place: "Kano" });
  check(kanoAgain.includes("Updated farm: Kano") && kanoAgain.includes("2 farms"), "the same place again updates that farm, not a copy");

  console.log("\n4. /plant and /mycrops");
  check((await ada("plant", { crop: "dragonfruit" })).includes("Supported crops"), "unknown crop lists supported crops");
  check((await ada("plant", { crop: "maize", date: "30-11-2026" })).startsWith("⚠️"), "bad date format is refused");
  const planted = await ada("plant", { crop: "maize", date: "2026-11-30" });
  check(planted.includes("Saved: maize planted on 2026-11-30"), "planting is saved");
  const mine = await ada("mycrops");
  check(mine.includes("Your crops near Kano"), "/mycrops shows crops near the registered place");
  check(mine.toLowerCase().includes("maize"), "/mycrops mentions maize");

  console.log("\n5. Users are kept apart");
  const bola = asUser("1000000002");
  check((await bola("mycrops")).includes("/register"), "a different Discord user is not registered");

  console.log("\n5b. Several farms");
  const chi = asUser("1000000003");
  await chi("register", { place: "Kano" });
  await chi("register", { place: "Abuja" });
  const list1 = await chi("farms");
  check(list1.includes("Kano") && list1.includes("Abuja"), "/farms lists both farms");
  check(/Abuja[^\n]*default/.test(list1) && !/Kano[^\n]*default/.test(list1), "the newest farm is the default");
  await chi("register", { place: "Kano" });
  check(/Kano[^\n]*default/.test(await chi("farms")), "registering a farm again makes it the default");

  const onAbuja = await chi("plant", { crop: "maize", date: "2026-11-30", farm: "abuja" });
  check(onAbuja.includes("Saved: maize") && onAbuja.includes("on Abuja"), "/plant can name a farm, ignoring capital letters");
  check((await chi("mycrops", { farm: "Abuja" })).includes("Your crops near Abuja"), "/mycrops can name a farm");
  check((await chi("mycrops")).startsWith("⚠️"), "crops belong to one farm: the default farm has none yet");
  check((await chi("forecast", { farm: "Abuja" })).includes("**Forecast for Abuja**"), "/forecast can name a farm");

  const nope = await chi("plant", { crop: "maize", farm: "Lagos" });
  check(nope.includes('no farm named "Lagos"') && nope.includes("Kano") && nope.includes("Abuja"), "an unknown farm name lists the real ones");

  const plot = await chi("register", { lat: 12.0, lon: 8.5, name: "Back plot" });
  check(plot.includes("Added farm: Back plot") && plot.includes("3 farms"), "a name with coordinates adds a farm");
  const moved = await chi("register", { lat: 12.1, lon: 8.5 });
  check(moved.includes("Updated farm: Back plot") && moved.includes("No name was given"), "coordinates with no name move the default farm, and say so");

  console.log("\n5c. /editfarm, /editcrop, /deletecrop, /deletefarm");
  const dayo = asUser("2000000001");
  await dayo("register", { place: "Kano" });
  // The memory store breaks same-millisecond ties by save order, which a real database's timestamps would not,
  // so wait a moment to keep "Abuja is newer than Kano" true when a rename re-saves Kano.
  await new Promise((r) => setTimeout(r, 5));
  await dayo("register", { place: "Abuja" });
  await dayo("plant", { crop: "maize", date: "2026-11-30", farm: "Abuja" }); // the "wrong farm" case

  check((await dayo("editfarm")).includes("what to change"), "/editfarm with nothing to change is refused");
  const renamed = await dayo("editfarm", { farm: "Kano", new_name: "Kano North" });
  check(renamed.includes("Kano North"), "/editfarm renames a farm");
  check(/Abuja[^\n]*default/.test(await dayo("farms")), "a rename does not make the farm the default");
  const dupName = await dayo("editfarm", { farm: "Kano North", new_name: "abuja" });
  check(dupName.startsWith("⚠️") && dupName.includes("already have a farm named"), "/editfarm refuses a name another farm has");

  check((await dayo("editcrop", { crop: "maize", farm: "Abuja" })).includes("what to change"), "/editcrop with nothing to change is refused");
  check((await dayo("editcrop", { crop: "maize", farm: "Abuja", move_to: "Lagos" })).includes('no farm named "Lagos"'), "/editcrop move_to an unknown farm is refused");
  check((await dayo("editcrop", { crop: "yam", farm: "Abuja", new_date: "2026-11-01" })).includes("found no yam"), "/editcrop on a crop that is not there says so");
  const fixedDate = await dayo("editcrop", { crop: "maize", farm: "Abuja", new_date: "2026-11-28" });
  check(fixedDate.includes("2026-11-28"), "/editcrop changes the planting date");
  const movedCrop = await dayo("editcrop", { crop: "maize", farm: "Abuja", move_to: "Kano North" });
  check(movedCrop.includes("Kano North"), "/editcrop moves a crop to another farm");
  check((await dayo("mycrops", { farm: "Abuja" })).startsWith("⚠️"), "the crop is no longer on the old farm");
  check((await dayo("mycrops", { farm: "Kano North" })).toLowerCase().includes("maize"), "the crop is now on the new farm");

  await dayo("plant", { crop: "maize", date: "2026-11-30", farm: "Kano North" });
  const ambiguous = await dayo("deletecrop", { crop: "maize", farm: "Kano North" });
  check(ambiguous.includes("planted_on") && ambiguous.includes("2026-11-28") && ambiguous.includes("2026-11-30"), "/deletecrop asks for the date when there are several matches");
  const preview = await dayo("deletecrop", { crop: "maize", farm: "Kano North", planted_on: "2026-11-30" });
  check(preview.includes("Nothing was deleted"), "/deletecrop without confirm only previews");
  check((await dayo("mycrops", { farm: "Kano North" })).includes("2026-11-30") || (await store.listPlantings((await store.findFarmer("discord", "2000000001", "Kano North"))!.id)).length === 2, "the preview deleted nothing");
  const gone = await dayo("deletecrop", { crop: "maize", farm: "Kano North", planted_on: "2026-11-30", confirm: true });
  check(gone.includes("Deleted"), "/deletecrop with confirm deletes the crop");
  const kanoNorth = (await store.findFarmer("discord", "2000000001", "Kano North"))!;
  check((await store.listPlantings(kanoNorth.id)).length === 1, "only the chosen planting was removed");

  check((await dayo("deletefarm")).startsWith("⚠️"), "/deletefarm needs a farm name");
  check((await dayo("deletefarm", { farm: "Lagos" })).includes('no farm named "Lagos"'), "/deletefarm on an unknown farm is refused");
  const farmPreview = await dayo("deletefarm", { farm: "Kano North" });
  check(farmPreview.includes("Nothing was deleted") && farmPreview.includes("1 crop record"), "/deletefarm without confirm only previews");
  check((await dayo("farms")).includes("Kano North"), "the farm is still there after the preview");
  check((await bola("deletefarm", { farm: "Kano North", confirm: true })).startsWith("⚠️"), "another user cannot delete this farm");
  check((await dayo("farms")).includes("Kano North"), "the farm survived the other user's attempt");
  const farmGone = await dayo("deletefarm", { farm: "Kano North", confirm: true });
  check(farmGone.includes("Deleted"), "/deletefarm with confirm deletes the farm");
  const afterDelete = await dayo("farms");
  check(!afterDelete.includes("Kano North") && afterDelete.includes("Abuja"), "the other farm is untouched");
  check((await store.listPlantings(kanoNorth.id)).length === 0, "the deleted farm's crops went with it");

  console.log("\n6. Other");
  check((await ada("nonsense")).includes("/nonsense"), "unknown command gets a readable reply");
  const long = Array.from({ length: 200 }, (_, i) => `line ${i} ${"x".repeat(30)}`).join("\n");
  const chunks = splitMessage(long);
  check(chunks.length > 1 && chunks.every((c) => c.length <= DISCORD_MESSAGE_LIMIT), "long text is split under 2000 characters");

  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll bot checks passed.");
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
