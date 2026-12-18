// Exercises place matching, the resolver, the online geocoder client and the tools that use them. No network and no
// database unless you pass --live.
//   npx tsx scripts/try-places.ts          fake gazetteer and geocoder, repeatable
//   npx tsx scripts/try-places.ts --live   also asks the real Open-Meteo geocoder about Kuje, Kujee and a village

import { foldName, scoreName, stateMatches } from "../lib/gazetteer";
import { geocodeOnline, type GeocodeHit } from "../lib/geocode";
import { createMemoryStore } from "../lib/farmers";
import {
  createLocationResolver,
  createLocationResolverFromEnv,
  createMemoryGeocodeCache,
  createMemoryPlaceStore,
} from "../lib/locations";
import type { PlaceRecord } from "../lib/gazetteer";
import { createSupabasePlaceBackend } from "../lib/places-supabase";
import { runTool, type ToolContext } from "../lib/tools";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;

// Test rows. Some places here are invented, to test names that two states share.
function rec(id: string, kind: PlaceRecord["kind"], name: string, state: string | null, lat: number, lon: number): PlaceRecord {
  return { id, kind, name, state, lga: null, lat, lon, zone: lat >= 10 ? "north" : lat >= 7.5 ? "middle_belt" : "south", source: "seed:test" };
}
const KUJE = "11111111-1111-5111-a111-111111111111";
const ADO_A = "22222222-2222-5222-a222-222222222222";
const ADO_B = "33333333-3333-5333-a333-333333333333";
const RECORDS = [
  rec(KUJE, "lga", "Kuje", "FCT", 8.88, 7.23),
  rec(ADO_A, "lga", "Ado", "Benue", 7.3, 6.9),
  rec(ADO_B, "lga", "Ado", "Ekiti", 7.6, 5.2),
];

function hit(id: number, name: string, state: string, lat: number, lon: number): GeocodeHit {
  return { id: `om:${id}`, name, state, lga: null, lat, lon, featureCode: "PPL", population: null };
}

async function main() {
  const live = process.argv.includes("--live");

  console.log("\n1. Matching names");
  check(foldName("Kuje LGA") === "kuje", "LGA is dropped from a name");
  check(foldName("Benin City") === "benin", "city is dropped from a name");
  check(foldName("Ìbàdàn") === "ibadan", "accents are dropped");
  check(scoreName("kuje", "Kuje") === 1, "same name scores 1");
  check(scoreName("kujee", "Kuje") >= 0.45 && scoreName("kujee", "Kuje") < 1, "a typo scores close but below 1");
  check(scoreName("kuj", "Kuje") >= 0.7, "the first letters score as a prefix");
  check(scoreName("paris", "Maiduguri") < 0.45, "an unrelated name scores low");
  check(stateMatches("FCT", "Federal Capital Territory") && stateMatches("kano state", "Kano"), "state names match loosely");
  check(!stateMatches("Kano", "Benue"), "a different state does not match");

  console.log("\n2. Resolver with a fake gazetteer and no geocoder");
  const offline = createLocationResolver({ places: createMemoryPlaceStore(RECORDS) });
  let r = await offline.resolve("Kano");
  check(r.status === "exact" && r.candidates[0].source === "builtin" && r.candidates[0].label === "Kano", "a built-in town is exact");
  r = await offline.resolve("kano state");
  check(r.status === "exact", "'kano state' is the same place");
  r = await offline.resolve("Kuje");
  check(r.status === "exact" && r.candidates[0].source === "gazetteer" && r.candidates[0].label === "Kuje, FCT", "an LGA in the gazetteer is exact, with its state");
  r = await offline.resolve("Kuje, FCT");
  check(r.status === "exact", "name and state is exact");
  r = await offline.resolve("Kuje, Kano");
  check(r.status === "confirm", "a name with the wrong state is not exact");
  r = await offline.resolve("Kujee");
  check(r.status === "confirm" && r.candidates[0].name === "Kuje", "a misspelling asks to confirm Kuje");
  r = await offline.resolve("Ado");
  check(r.status === "confirm" && r.candidates.filter((c) => c.name === "Ado").length === 2, "a name two states share asks which one");
  r = await offline.resolve("Ado, Benue");
  check(r.status === "exact" && r.candidates[0].placeId === ADO_A, "adding the state makes it exact");
  r = await offline.resolve("Zzzzqq");
  check(r.status === "none" && r.candidates.length === 0, "nonsense finds nothing");
  r = await offline.resolve("x");
  check(r.status === "none", "one letter finds nothing");

  console.log("\n3. Resolver with a fake geocoder and cache");
  let calls = 0;
  let clock = 1_000_000;
  const geocode = async (q: string): Promise<GeocodeHit[]> => {
    calls++;
    return q === "tiny hamlet" ? [hit(7, "Tiny Hamlet", "Niger", 9.5, 6.5)] : [];
  };
  const withNet = createLocationResolver({
    places: createMemoryPlaceStore(RECORDS),
    cache: createMemoryGeocodeCache(),
    geocode,
    geocodeById: async (id) => (id === "om:7" ? hit(7, "Tiny Hamlet", "Niger", 9.5, 6.5) : null),
    now: () => clock,
    log: () => {},
  });
  await withNet.resolve("Kano");
  await withNet.resolve("Kuje");
  check(calls === 0, "a strong local match never asks the geocoder");
  r = await withNet.resolve("Tiny Hamlet");
  check(r.status === "exact" && r.candidates[0].source === "open-meteo" && r.candidates[0].confidence === 0.9, "a place from the geocoder is exact, trusted a little less");
  await withNet.resolve("Tiny Hamlet");
  check(calls === 1, "the second lookup is served from the cache");
  await withNet.resolve("Nowhere Town");
  await withNet.resolve("Nowhere Town");
  check(calls === 2, "a miss is cached too");
  clock += 2 * 86_400_000;
  await withNet.resolve("Nowhere Town");
  check(calls === 3, "a miss is tried again after a day");
  const byBuiltin = await withNet.byId("builtin:kano");
  check(byBuiltin?.label === "Kano", "place_id of a built-in town works");
  const byUuid = await withNet.byId(ADO_B);
  check(byUuid?.label === "Ado, Ekiti", "place_id of a gazetteer row works");
  const byOm = await withNet.byId("om:7");
  check(byOm?.name === "Tiny Hamlet" && byOm.confidence === 0.9, "place_id of a geocoder place works");
  check((await withNet.byId("om:999")) === null && (await withNet.byId("nonsense")) === null, "unknown place_ids give null");

  const broken = createLocationResolver({
    geocode: async () => {
      throw new Error("down");
    },
    log: () => {},
  });
  r = await broken.resolve("Somewhere Far");
  check(r.status === "none" && r.lookupFailed === true, "a geocoder outage is reported, not hidden");
  check((await broken.resolve("Lagos")).status === "exact", "built-in towns still work when the geocoder is down");

  console.log("\n4. The geocoder client");
  let seenUrl = "";
  const fakeFetch = (async (url: string | URL | Request) => {
    seenUrl = String(url);
    return new Response(
      JSON.stringify({
        results: [
          { id: 1, name: "Kuje", latitude: 8.88, longitude: 7.23, country_code: "NG", admin1: "Federal Capital Territory", admin2: "Kuje", feature_code: "ADM2", population: 1000 },
          { id: 2, name: "Kuje", latitude: 5.6, longitude: -0.2, country_code: "GH", admin1: "Greater Accra", feature_code: "PPL" },
          { id: 3, name: "Kuje Hill", latitude: 8.9, longitude: 7.2, country_code: "NG", admin1: "FCT", feature_code: "HLL" },
          { id: 4, name: "Kuje", latitude: 51.0, longitude: 3.0, country_code: "NG", admin1: "Bad", feature_code: "PPL" },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  const hits = await geocodeOnline("Kuje", { fetch: fakeFetch });
  check(seenUrl.includes("countryCode=NG") && seenUrl.includes("name=Kuje"), "it asks for Nigeria only");
  check(hits.length === 1 && hits[0].id === "om:1" && hits[0].state === "Federal Capital Territory", "other countries, hills and far-off points are dropped");

  console.log("\n5. The Supabase backend (fake fetch)");
  const sent: { url: string; method: string; body: string }[] = [];
  const supaFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), method: init?.method ?? "GET", body: String(init?.body ?? "") });
    const u = String(url);
    if (u.includes("rpc/search_places")) return new Response(JSON.stringify([{ id: KUJE, kind: "lga", name: "Kuje", state: "FCT", lga: null, lat: 8.88, lon: 7.23, zone: "middle_belt", source: "seed:test" }]), { status: 200 });
    if (u.includes("geocode_cache") && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify([{ key: "q:kuje", hits: [], fetched_at: "2026-12-01T00:00:00Z" }]), { status: 200 });
    return new Response(null, { status: 201 });
  }) as typeof fetch;
  const backend = createSupabasePlaceBackend({ url: "https://x.supabase.co", key: "sb_secret_test", fetch: supaFetch });
  const found = await backend.places.search("kuje", 5);
  check(found[0].name === "Kuje" && sent[0].url.endsWith("/rest/v1/rpc/search_places") && sent[0].body === JSON.stringify({ q: "kuje", lim: 5 }), "search calls the search_places function");
  const cached = await backend.cache.get("q:kuje");
  check(cached?.hits.length === 0 && cached.fetchedAt === Date.parse("2026-12-01T00:00:00Z"), "the cache reads a row");
  await backend.cache.set("q:kuje", [], 1_000);
  const write = sent[sent.length - 1];
  check(write.method === "POST" && write.url.includes("geocode_cache?on_conflict=key"), "the cache writes with an upsert");

  console.log("\n6. The tools");
  const locations = createLocationResolver({ places: createMemoryPlaceStore(RECORDS), log: () => {} });
  const store = createMemoryStore();
  const ctx: ToolContext = { store, locations, caller: { ownerId: "1000000001" } };

  let out = await runTool("resolve_location", { query: "Kujee" }, ctx);
  check(out.ok && (out.result as Any).status === "confirm" && (out.result as Any).candidates[0].place_id === KUJE, "resolve_location returns candidates with their place_id");
  out = await runTool("resolve_location", { query: "Kuje, FCT" }, ctx);
  check(out.ok && (out.result as Any).status === "exact", "resolve_location says exact for name and state");
  out = await runTool("resolve_location", {}, ctx);
  check(!out.ok, "resolve_location needs a query");

  out = await runTool("register_farmer", { place: "Kujee", name: "Test farm" }, ctx);
  check(!out.ok && out.error.includes("Did you mean") && out.error.includes(KUJE), "a misspelled place is not saved: the person is asked");
  out = await runTool("get_forecast", { place: "Ado" }, { ...ctx, fetchForecast: async () => { throw new Error("must not be called"); } });
  check(!out.ok && out.error.includes("Ado, Benue") && out.error.includes("Ado, Ekiti"), "an ambiguous place lists both");
  out = await runTool("register_farmer", { place_id: KUJE, name: "Kuje farm" }, ctx);
  check(out.ok && (out.result as Any).location === "Kuje, FCT", "a confirmed place_id saves the farm");
  let farm = (await store.listFarmers("discord", "1000000001"))[0];
  check(farm.placeId === KUJE && farm.geocodeSource === "gazetteer" && farm.geocodeConfidence === 1, "the farm keeps where its location came from");
  out = await runTool("update_farm", { farm: "Kuje farm", lat: 9.1, lon: 7.4 }, ctx);
  farm = (await store.listFarmers("discord", "1000000001"))[0];
  check(out.ok && farm.placeId === null && farm.geocodeSource === "coordinates", "moving by coordinates replaces the origin");
  out = await runTool("register_farmer", { place: "Kano", name: "Kano farm" }, ctx);
  const kano = (await store.listFarmers("discord", "1000000001")).find((f) => f.name === "Kano farm");
  check(out.ok && kano?.geocodeSource === "builtin" && kano.geocodeConfidence === 1, "a built-in town is saved as builtin");
  out = await runTool("register_farmer", { place_id: "om:123456" }, ctx);
  check(!out.ok && out.error.includes("place_id"), "a place_id nobody knows is refused");
  out = await runTool("get_forecast", { place: "Atlantis" }, { store });
  check(!out.ok && out.error.includes("Known places"), "with no resolver passed, an unknown place still lists the built-in ones");

  if (live) {
    console.log("\n7. Live: Open-Meteo geocoder");
    const resolver = createLocationResolverFromEnv({ ...process.env, SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined });
    for (const q of ["Kuje", "Kujee", "Kuje, FCT", "Ado Ekiti", "Gwagwalada"]) {
      const res = await resolver.resolve(q);
      console.log(`  "${q}" -> ${res.status}: ${res.candidates.map((c) => `${c.label} [${c.source} ${c.confidence}]`).join("; ") || "(nothing)"}`);
    }
    const kuje = await resolver.resolve("Kuje");
    check(kuje.candidates.length > 0, "the live geocoder knows Kuje");
  }

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
