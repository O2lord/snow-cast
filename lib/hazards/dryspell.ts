// Dry-spell hazard from the forecast's longest run of dry days (a day under THRESHOLDS.dryDayMm of rain, 1 mm).
//
// Levels (first-pass values):
//   moderate  a run of at least THRESHOLDS.drySpellDays (5): the same line as the "dry spell" flag in lib/weather.ts, so a
//             moderate level and a flagged dry spell always go together.
//   high      a run of 7 days or more. With a 7-day forecast that means every day is dry.
//   low       a run one day short of the line (4 days).
//
// IMPORTANT, read before showing this on a map: this grades the WEATHER, not the season. In the northern dry season
// (roughly November to March) a week without rain is normal and harms nothing, because nothing rain-fed is growing.
// Crops are what make a dry spell matter, and that is lib/advice.ts's job. So a public map should label this "no rain
// forecast", not "drought", and the alert job must only warn farmers who have a crop in a water-sensitive stage.
// A real drought needs rainfall history (NASA POWER or CHIRPS), which is not used yet.

import { longestDryRun, THRESHOLDS, type DailyForecast } from "../weather";
import type { HazardReading } from "./types";

export const DRYSPELL = {
  lowDays: THRESHOLDS.drySpellDays - 1,
  moderateDays: THRESHOLDS.drySpellDays,
  highDays: 7,
} as const;

export function assessDrySpell(days: DailyForecast[]): HazardReading {
  if (days.length === 0) {
    return { kind: "dryspell", level: "none", value: 0, unit: "days", dates: [], note: "No rain data." };
  }

  const run = longestDryRun(days);
  const length = run?.days ?? 0;
  const start = run ? days.findIndex((d) => d.date === run.startDate) : -1;
  const dates = run && start !== -1 ? days.slice(start, start + length).map((d) => d.date) : [];
  const span = run ? `${length} day${length === 1 ? "" : "s"} from ${run.startDate}` : "";

  if (length >= DRYSPELL.highDays) {
    return { kind: "dryspell", level: "high", value: length, unit: "days", dates, note: `No significant rain forecast for ${span}.` };
  }
  if (length >= DRYSPELL.moderateDays) {
    return { kind: "dryspell", level: "moderate", value: length, unit: "days", dates, note: `No significant rain forecast for ${span}.` };
  }
  if (length >= DRYSPELL.lowDays) {
    return {
      kind: "dryspell",
      level: "low",
      value: length,
      unit: "days",
      dates,
      note: `${span} without significant rain, one day short of a dry spell.`,
    };
  }
  return {
    kind: "dryspell",
    level: "none",
    value: length,
    unit: "days",
    dates: [],
    note: length === 0 ? "Rain is forecast every day." : `The longest dry run is ${length} day${length === 1 ? "" : "s"}.`,
  };
}
