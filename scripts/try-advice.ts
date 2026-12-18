// Check the advice rules with fake forecasts (no network): npx tsx scripts/try-advice.ts
// Exits with code 1 if any expectation fails.
import { getAdvice } from "../lib/advice";
import type { Advice } from "../lib/advice";
import { deriveFlags } from "../lib/weather";
import type { DailyForecast, Forecast } from "../lib/weather";

const MS_PER_DAY = 86_400_000;

function addDays(date: string, n: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + n * MS_PER_DAY).toISOString().slice(0, 10);
}

// Build a 7-day forecast from a rain list (mm per day) and a max temperature.
function fakeForecast(start: string, rain: number[], tempMax = 31): Forecast {
  const days: DailyForecast[] = rain.map((mm, i) => ({
    date: addDays(start, i),
    tempMaxC: tempMax,
    tempMinC: 20,
    rainMm: mm,
    rainProbabilityPct: mm > 0 ? 80 : 0,
  }));
  return { lat: 0, lon: 0, timezone: "Africa/Lagos", fetchedAt: start, days, flags: deriveFlags(days) };
}

const DRY = [0, 0, 0, 0, 0, 0, 0];
const SHOWERS = [3, 0, 5, 0, 2, 0, 4]; // some rain, no dry spell, nothing heavy
const HEAVY = [0, 30, 2, 0, 0, 3, 0]; // one heavy day on day 2

let failures = 0;

function codes(a: Advice): string[] {
  return a.items.map((i) => i.code);
}

function show(label: string, a: Advice) {
  console.log(`\n${label}`);
  console.log(`  status=${a.status} stage=${a.stage?.name ?? "-"} dap=${a.daysAfterPlanting}`);
  for (const i of a.items) console.log(`  [${i.severity}] ${i.code}: ${i.message}`);
}

function expect(label: string, a: Advice, present: string[], absent: string[] = []) {
  show(label, a);
  const got = codes(a);
  for (const c of present) {
    if (!got.includes(c)) {
      failures++;
      console.error(`  FAIL: expected ${c}`);
    }
  }
  for (const c of absent) {
    if (got.includes(c)) {
      failures++;
      console.error(`  FAIL: did not expect ${c}`);
    }
  }
}

const planted = "2026-05-20"; // maize in the middle belt: day 5 emergence, 31 vegetative, 53 flowering, 113 maturity
const base = { crop: "maize", zone: "middle_belt" as const, plantedOn: planted };

function run(today: string, rain: number[], extra: { tempMax?: number; irrigated?: boolean; crop?: string; plantedOn?: string } = {}) {
  return getAdvice({
    ...base,
    crop: extra.crop ?? base.crop,
    plantedOn: extra.plantedOn ?? base.plantedOn,
    today,
    forecast: fakeForecast(today, rain, extra.tempMax),
    irrigated: extra.irrigated,
  });
}

// 1. Heavy rain in a fertilizer stage: hold the fertilizer, no "good time" message.
expect("1. Vegetative (day 31), heavy rain", run("2026-06-20", HEAVY), ["FERT_DELAY", "HEAVY_RAIN"], ["FERT_WINDOW", "DRY_SPELL"]);

// 2. Dry spell during flowering, rain-fed: strong warning.
expect("2. Flowering (day 53), dry week, rain-fed", run("2026-07-12", DRY), ["DRY_SPELL"], ["IRRIGATE", "DRY_SPELL_MILD"]);

// 3. Same dry spell but the farmer waters: softer wording, no rainfall alarm.
expect("3. Flowering, dry week, irrigated", run("2026-07-12", DRY, { irrigated: true }), ["IRRIGATE"], ["DRY_SPELL"]);

// 4. Dry spell right after planting is also water-sensitive.
expect("4. Emergence (day 5), dry week", run("2026-05-25", DRY), ["DRY_SPELL"]);

// 5. Dry spell in a stage that is not water-critical: mild note, and wait before fertilizer.
expect("5. Vegetative (day 31), dry week", run("2026-06-20", DRY), ["DRY_SPELL_MILD", "FERT_WAIT_DRY"], ["FERT_WINDOW", "DRY_SPELL"]);

// 6. Dry weather at harvest is good news, not a warning.
expect("6. Maturity (day 113), dry week", run("2026-09-10", DRY), ["GOOD_HARVEST_WEATHER"], ["DRY_SPELL", "DRY_SPELL_MILD"]);

// 7. Heavy rain at harvest: harvest first.
expect("7. Maturity (day 113), heavy rain", run("2026-09-10", HEAVY), ["HARVEST_BEFORE_RAIN"], ["HEAVY_RAIN"]);

// 8. Normal showers in a fertilizer stage: fertilizer window is open.
expect("8. Vegetative (day 31), light showers", run("2026-06-20", SHOWERS), ["FERT_WINDOW"], ["FERT_DELAY", "DRY_SPELL", "DRY_SPELL_MILD"]);

// 9. Heat during flowering.
expect("9. Flowering (day 53), 36C", run("2026-07-12", SHOWERS, { tempMax: 36 }), ["HEAT_STRESS"]);

// 10. Not planted yet: a dry spell must not produce any weather advice.
const future = run("2026-11-30", DRY, { plantedOn: "2026-12-10" });
expect("10. Planting date in the future, dry week", future, ["NOT_PLANTED_YET"], ["DRY_SPELL", "DRY_SPELL_MILD", "FERT_WINDOW"]);

// 11. Long past harvest.
const old = run("2027-01-20", SHOWERS);
expect("11. Past the expected harvest period", old, ["PAST_HARVEST_WINDOW"]);
if (old.status !== "past_expected_harvest") {
  failures++;
  console.error("  FAIL: status should be past_expected_harvest");
}

// 12. Unknown crop.
const unknown = run("2026-06-20", SHOWERS, { crop: "wheat" });
expect("12. Unknown crop", unknown, ["UNKNOWN_CROP"]);

// 13. A heads-up for the next stage: day 44 is 6 days before flowering starts on day 50.
const heads = run("2026-07-03", SHOWERS);
expect("13. Vegetative (day 44), flowering coming", heads, ["NEXT_STAGE"]);

// 14. Draft calendars are always disclosed; most urgent advice comes first.
const draft = run("2026-07-12", DRY);
if (!codes(draft).includes("DRAFT_CALENDAR")) {
  failures++;
  console.error("FAIL: draft calendar should be disclosed");
}
if (draft.items[0].severity !== "warning") {
  failures++;
  console.error("FAIL: warnings should sort first");
}

console.log(failures === 0 ? "\nAll advice checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
