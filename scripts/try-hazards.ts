// Check the hazard engine with fake forecasts (no network): npx tsx scripts/try-hazards.ts
// Exits with code 1 if any expectation fails.
import { assessHazards, DRYSPELL, HEAT, RAIN } from "../lib/hazards";
import type { HazardAssessment, HazardLevel } from "../lib/hazards";
import { deriveFlags, THRESHOLDS } from "../lib/weather";
import type { DailyForecast } from "../lib/weather";

const MS_PER_DAY = 86_400_000;
const START = "2026-12-03";

function addDays(date: string, n: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + n * MS_PER_DAY).toISOString().slice(0, 10);
}

function make(rain: number[], temps: number[] | number = 31): DailyForecast[] {
  return rain.map((mm, i) => ({
    date: addDays(START, i),
    tempMaxC: typeof temps === "number" ? temps : temps[i],
    tempMinC: 20,
    rainMm: mm,
    rainProbabilityPct: mm > 0 ? 80 : 0,
  }));
}

let failures = 0;
let checks = 0;

function check(label: string, ok: boolean, detail = "") {
  checks++;
  if (!ok) {
    failures++;
    console.error(`FAIL: ${label}${detail ? ` (${detail})` : ""}`);
  }
}

function must(days: DailyForecast[]): HazardAssessment {
  const a = assessHazards(days);
  if (!a) throw new Error("expected an assessment");
  return a;
}

const SHOWERS = [3, 0, 5, 0, 2, 0, 4];

// ---- 1. The levels are built from the thresholds in lib/weather.ts ----
check("heat moderate line is the heat-stress threshold", HEAT.moderateC === THRESHOLDS.heatStressC);
check("rain moderate line is the heavy-rain threshold", RAIN.moderateMm === THRESHOLDS.heavyRainMm);
check("dry spell moderate line is the dry-spell length", DRYSPELL.moderateDays === THRESHOLDS.drySpellDays);

// ---- 2. Heat boundaries ----
const heatLevel = (temps: number[]): HazardLevel => must(make(SHOWERS, temps)).heat.level;
check("heat: all 31 is none", heatLevel([31, 31, 31, 31, 31, 31, 31]) === "none");
check("heat: 32.9 is none", heatLevel([32.9, 31, 31, 31, 31, 31, 31]) === "none");
check("heat: 33 is low", heatLevel([33, 31, 31, 31, 31, 31, 31]) === "low");
check("heat: 34.9 is low", heatLevel([34.9, 31, 31, 31, 31, 31, 31]) === "low");
check("heat: 35 is moderate", heatLevel([35, 31, 31, 31, 31, 31, 31]) === "moderate");
check("heat: two days at 36 is moderate", heatLevel([36, 36, 31, 31, 31, 31, 31]) === "moderate");
check("heat: three days at 35 is high", heatLevel([35, 35, 35, 31, 31, 31, 31]) === "high");
check("heat: one day at 40 is high", heatLevel([40, 31, 31, 31, 31, 31, 31]) === "high");
const hot = must(make(SHOWERS, [35, 36, 31, 31, 31, 31, 31])).heat;
check("heat: value is the peak and dates are the hot days", hot.value === 36 && hot.dates.length === 2, JSON.stringify(hot));

// ---- 3. Rain boundaries ----
const rainLevel = (rain: number[]): HazardLevel => must(make(rain)).rain.level;
check("rain: all light is none", rainLevel([3, 0, 5, 0, 2, 0, 4]) === "none");
check("rain: 12.4 is none", rainLevel([12.4, 0, 0, 0, 0, 0, 0]) === "none");
check("rain: 12.5 is low", rainLevel([12.5, 0, 0, 0, 0, 0, 0]) === "low");
check("rain: 24.9 is low", rainLevel([24.9, 0, 0, 0, 0, 0, 0]) === "low");
check("rain: 25 is moderate", rainLevel([25, 0, 0, 0, 0, 0, 0]) === "moderate");
check("rain: 49.9 is moderate", rainLevel([49.9, 0, 0, 0, 0, 0, 0]) === "moderate");
check("rain: 50 is high", rainLevel([50, 0, 0, 0, 0, 0, 0]) === "high");
check("rain: 25+25+25 over three days is high", rainLevel([0, 25, 25, 25, 0, 0, 0]) === "high");
check("rain: 24+24+24 over three days stays low", rainLevel([0, 24, 24, 24, 0, 0, 0]) === "low");
check("rain: 25+25 and a gap is moderate", rainLevel([25, 0, 25, 0, 25, 0, 0]) === "moderate");
const wet = must(make([0, 25, 25, 25, 0, 0, 0])).rain;
check("rain: a three-day high names those three days", wet.dates.length === 3 && wet.dates[0] === addDays(START, 1), JSON.stringify(wet));

// ---- 4. Dry spell boundaries ----
const dryLevel = (n: number): HazardLevel => must(make([...Array(n).fill(0), ...Array(7 - n).fill(5)])).dryspell.level;
check("dry: 3 dry days is none", dryLevel(3) === "none");
check("dry: 4 dry days is low", dryLevel(4) === "low");
check("dry: 5 dry days is moderate", dryLevel(5) === "moderate");
check("dry: 6 dry days is moderate", dryLevel(6) === "moderate");
check("dry: 7 dry days is high", dryLevel(7) === "high");
check("dry: 0.9 mm counts as dry, 1 mm does not", must(make([0.9, 0.9, 0.9, 0.9, 0.9, 1, 1])).dryspell.value === 5 && must(make([1, 1, 1, 1, 1, 1, 1])).dryspell.value === 0);
const run = must(make([5, 0, 0, 0, 0, 0, 5])).dryspell;
check("dry: the run's dates are the dry days", run.dates.length === 5 && run.dates[0] === addDays(START, 1) && run.value === 5, JSON.stringify(run));
const twoRuns = must(make([0, 0, 5, 0, 0, 0, 0])).dryspell;
check("dry: the longest of two runs wins", twoRuns.value === 4 && twoRuns.dates[0] === addDays(START, 3), JSON.stringify(twoRuns));

// ---- 5. Overall is the worst of the three ----
const mixed = must(make([0, 30, 0, 0, 0, 0, 0], 31));
check("overall: heavy rain makes moderate", mixed.rain.level === "moderate" && mixed.overall === "moderate");
const calm = must(make(SHOWERS));
check("overall: a calm week is none", calm.overall === "none");
const bad = must(make([0, 0, 0, 0, 0, 0, 0], 41));
check("overall: a hot dry week is high", bad.overall === "high" && bad.heat.level === "high" && bad.dryspell.level === "high");

// ---- 6. Missing data is not "no risk" ----
check("empty forecast gives null", assessHazards([]) === null);
check("all-NaN temperatures give null", assessHazards(make(SHOWERS, Array(7).fill(NaN))) === null);
check("one NaN day is skipped, not fatal", must(make(SHOWERS, [NaN, 36, 31, 31, 31, 31, 31])).heat.level === "moderate");

// ---- 7. A level and an advice flag never disagree ----
// 3000 pseudo-random forecasts. "Flag set" must mean "level at least moderate", for all three hazards.
let seed = 12345;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
let disagreements = 0;
for (let n = 0; n < 3000; n++) {
  const rain = Array.from({ length: 7 }, () => (rnd() < 0.5 ? 0 : Math.round(rnd() * 70 * 10) / 10));
  const temps = Array.from({ length: 7 }, () => Math.round((28 + rnd() * 14) * 10) / 10);
  const days = make(rain, temps);
  const a = must(days);
  const f = deriveFlags(days);
  const atLeastModerate = (l: HazardLevel) => l === "moderate" || l === "high";
  if (atLeastModerate(a.heat.level) !== (f.heatStressDays.length > 0)) disagreements++;
  if (atLeastModerate(a.rain.level) !== (f.heavyRainDays.length > 0)) disagreements++;
  if (atLeastModerate(a.dryspell.level) !== (f.drySpell !== null)) disagreements++;
}
check("levels and advice flags agree on 3000 random forecasts", disagreements === 0, `${disagreements} disagreements`);

// ---- 8. deriveFlags still behaves after the longestDryRun refactor ----
const flags = deriveFlags(make([0, 0, 0, 0, 0, 0, 3]));
check("deriveFlags: six dry days is a spell from day 1", flags.drySpell?.days === 6 && flags.drySpell.startDate === START);
check("deriveFlags: four dry days is no spell", deriveFlags(make([0, 0, 0, 0, 3, 3, 3])).drySpell === null);

console.log(`\n${checks} checks.`);
console.log(failures === 0 ? "All hazard checks passed." : `${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
