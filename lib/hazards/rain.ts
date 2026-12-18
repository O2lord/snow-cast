// Heavy-rain hazard from the forecast's daily rain totals.
//
// Levels (first-pass values):
//   moderate  at least one day at or above THRESHOLDS.heavyRainMm (25 mm): the same line as the "heavy rain" flag in
//             lib/weather.ts, so a moderate level and a flagged heavy-rain day always go together.
//   high      a day at or above twice that (50 mm), or three days in a row adding up to 75 mm or more. (Every such
//             window holds a day of 25 mm or more, so "high" is always also "moderate" by the flag.)
//   low       a day of at least half the line (12.5 mm) but none at or above it.
// Rain forecast on a grid is smoothed: a model's 25 mm day can be a local 60 mm storm. This says "heavy rain is likely
// nearby", not "this field will flood". River levels are not used yet (the flood API is a later addition).

import { THRESHOLDS, type DailyForecast } from "../weather";
import type { HazardReading } from "./types";

export const RAIN = {
  lowMm: THRESHOLDS.heavyRainMm / 2,
  moderateMm: THRESHOLDS.heavyRainMm,
  highMm: THRESHOLDS.heavyRainMm * 2,
  highThreeDayMm: THRESHOLDS.heavyRainMm * 3,
} as const;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function assessRain(days: DailyForecast[]): HazardReading {
  const usable = days.filter((d) => Number.isFinite(d.rainMm));
  if (usable.length === 0) {
    return { kind: "rain", level: "none", value: 0, unit: "mm", dates: [], note: "No rain data." };
  }

  const peak = usable.reduce((m, d) => Math.max(m, d.rainMm), 0);
  const value = round1(peak);

  // The wettest three days in a row.
  let worst = { total: 0, start: 0 };
  for (let i = 0; i + 2 < usable.length; i++) {
    const total = usable[i].rainMm + usable[i + 1].rainMm + usable[i + 2].rainMm;
    if (total > worst.total) worst = { total, start: i };
  }

  const heavyDays = usable.filter((d) => d.rainMm >= RAIN.moderateMm).map((d) => d.date);

  if (peak >= RAIN.highMm || worst.total >= RAIN.highThreeDayMm) {
    const wet =
      peak >= RAIN.highMm
        ? usable.filter((d) => d.rainMm >= RAIN.highMm).map((d) => d.date)
        : usable.slice(worst.start, worst.start + 3).map((d) => d.date);
    return {
      kind: "rain",
      level: "high",
      value,
      unit: "mm",
      dates: wet,
      note:
        peak >= RAIN.highMm
          ? `Very heavy rain: up to ${value} mm in a day (${wet.join(", ")}).`
          : `Very wet spell: ${round1(worst.total)} mm over three days (${wet.join(", ")}).`,
    };
  }
  if (heavyDays.length >= 1) {
    return {
      kind: "rain",
      level: "moderate",
      value,
      unit: "mm",
      dates: heavyDays,
      note: `Heavy rain: up to ${value} mm in a day (${heavyDays.join(", ")}).`,
    };
  }
  if (peak >= RAIN.lowMm) {
    const wet = usable.filter((d) => d.rainMm >= RAIN.lowMm).map((d) => d.date);
    return {
      kind: "rain",
      level: "low",
      value,
      unit: "mm",
      dates: wet,
      note: `Some strong rain: up to ${value} mm in a day, under the ${RAIN.moderateMm} mm heavy-rain line.`,
    };
  }
  return { kind: "rain", level: "none", value, unit: "mm", dates: [], note: `No heavy rain: the wettest day is ${value} mm.` };
}
