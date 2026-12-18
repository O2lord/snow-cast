// Check the hazard snapshot job with fake forecasts and an in-memory store (no network):
//   npx tsx scripts/try-snapshots.ts
// Exits with code 1 if any expectation fails.
import { createMemoryHazardStore, runHazardSnapshot, type HazardPlace } from "../lib/hazard-snapshots";
import type { DailyForecast } from "../lib/weather";

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  if (!ok) {
    failures++;
    console.error(`FAIL: ${label}${detail ? ` (${detail})` : ""}`);
  }
}

function forecast(startDay: number, temp: number, rain: number): DailyForecast[] {
  return Array.from({ length: 7 }, (_, i) => ({
    date: `2026-12-${String(startDay + i).padStart(2, "0")}`,
    tempMaxC: temp,
    tempMinC: 20,
    rainMm: rain,
    rainProbabilityPct: rain > 0 ? 80 : 0,
  }));
}

const places: HazardPlace[] = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, lat: 9 + i / 10, lon: 8 }));
const NOW = new Date("2026-12-03T06:00:00Z");

async function main() {
  // ---- 1. Normal run: batches of 3, one place with no data, one with no temperatures ----
  const store = createMemoryHazardStore(places);
  const batchesSeen: number[] = [];
  const summary = await runHazardSnapshot({
    store,
    batchSize: 3,
    pauseMs: 0,
    now: () => NOW,
    fetchDaily: async (points) => {
      batchesSeen.push(points.length);
      return points.map((p) => {
        const idx = Math.round((p.lat - 9) * 10);
        if (idx === 2) return null; // Open-Meteo had nothing for this point
        if (idx === 5) return forecast(3, NaN, 5); // no usable temperatures
        if (idx === 0) return forecast(3, 41, 0); // very hot and dry
        return forecast(3, 30, 5);
      });
    },
  });
  check("batches are the size asked for", batchesSeen.join(",") === "3,3,1", batchesSeen.join(","));
  check("summary counts places", summary.places === 7);
  check("two places have no data", summary.noData === 2, String(summary.noData));
  check("three rows for each of the five places with data", summary.written === 15 && store.rows.size === 15, `${summary.written}/${store.rows.size}`);
  check("no batch failed", summary.failedBatches === 0);
  check("a place with no data gets no rows (never 'none')", ![...store.rows.values()].some((r) => r.place_id === "p2" || r.place_id === "p5"));

  const hot = store.rows.get("p0|heat|2026-12-03");
  check("hot place is graded high for heat", hot?.level === "high" && hot.unit === "°C" && hot.value === 41, JSON.stringify(hot));
  check("dry place has a dry-spell row", store.rows.get("p0|dryspell|2026-12-03")?.unit === "days");
  check("as_of is the first forecast day", [...store.rows.values()].every((r) => r.as_of === "2026-12-03"));
  check("computed_at is the job time", [...store.rows.values()].every((r) => r.computed_at === NOW.toISOString()));

  // ---- 2. Run again the same day: rows are replaced, not doubled ----
  await runHazardSnapshot({ store, batchSize: 3, pauseMs: 0, now: () => NOW, fetchDaily: async (pts) => pts.map(() => forecast(3, 30, 5)) });
  check("a second run the same day does not add rows", store.rows.size === 21, String(store.rows.size));
  check("the second run replaced the hot reading", store.rows.get("p0|heat|2026-12-03")?.level === "none");

  // ---- 3. A failing batch is counted and the rest are still written ----
  const store2 = createMemoryHazardStore(places);
  let call = 0;
  const failed = await runHazardSnapshot({
    store: store2,
    batchSize: 3,
    pauseMs: 0,
    now: () => NOW,
    fetchDaily: async (pts) => {
      call++;
      if (call === 2) throw new Error("Open-Meteo request failed: 429");
      return pts.map(() => forecast(3, 30, 5));
    },
  });
  check("one failed batch is counted", failed.failedBatches === 1 && failed.errors[0].includes("429"), JSON.stringify(failed));
  check("the other batches were written", failed.written === 12 && store2.rows.size === 12, String(store2.rows.size));
  check("a failed batch writes nothing for its places", ![...store2.rows.values()].some((r) => ["p3", "p4", "p5"].includes(r.place_id)));

  // ---- 4. A short answer is an error, never a guess about which entry is which ----
  const store3 = createMemoryHazardStore(places.slice(0, 3));
  const short = await runHazardSnapshot({ store: store3, pauseMs: 0, fetchDaily: async () => [forecast(3, 30, 5)] });
  check("an answer with the wrong number of forecasts writes nothing", short.failedBatches === 1 && store3.rows.size === 0);

  // ---- 5. No places is a quiet no-op ----
  const none = await runHazardSnapshot({ store: createMemoryHazardStore([]), pauseMs: 0, fetchDaily: async () => [] });
  check("no places, no work", none.places === 0 && none.written === 0 && none.failedBatches === 0);

  console.log(failures === 0 ? "All snapshot checks passed." : `${failures} check(s) failed.`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
