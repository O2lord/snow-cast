// Heat hazard from the forecast's daily maximum temperature.
//
// Levels (first-pass values, review with an agronomist like THRESHOLDS in lib/weather.ts):
//   moderate  at least one day at or above THRESHOLDS.heatStressC (35 °C). This is the same line as the "heat stress"
//             flag in lib/weather.ts, so a moderate heat level and a flagged heat day always go together.
//   high      three or more such days in the window, or any single day at or above 40 °C.
//   low       a day within 2 °C of the line (33 °C or more) but none at or above it.
// Air temperature only. Humidity and night heat are not used, so this is not a heat-index and does not claim to be.

import { THRESHOLDS, type DailyForecast } from "../weather";
import type { HazardReading } from "./types";

export const HEAT = {
  lowC: THRESHOLDS.heatStressC - 2,
  moderateC: THRESHOLDS.heatStressC,
  extremeC: 40,
  highDays: 3,
} as const;

export function assessHeat(days: DailyForecast[]): HazardReading {
  const usable = days.filter((d) => Number.isFinite(d.tempMaxC));
  const peak = usable.reduce((m, d) => Math.max(m, d.tempMaxC), -Infinity);
  const hot = usable.filter((d) => d.tempMaxC >= HEAT.moderateC).map((d) => d.date);

  if (usable.length === 0) {
    return { kind: "heat", level: "none", value: 0, unit: "°C", dates: [], note: "No temperature data." };
  }

  const value = Math.round(peak * 10) / 10;

  if (peak >= HEAT.extremeC || hot.length >= HEAT.highDays) {
    const days = usable.filter((d) => d.tempMaxC >= HEAT.moderateC).map((d) => d.date);
    return {
      kind: "heat",
      level: "high",
      value,
      unit: "°C",
      dates: days,
      note: `Very hot: up to ${value} °C, with ${days.length} day${days.length === 1 ? "" : "s"} at ${HEAT.moderateC} °C or more (${days.join(", ")}).`,
    };
  }
  if (hot.length >= 1) {
    return {
      kind: "heat",
      level: "moderate",
      value,
      unit: "°C",
      dates: hot,
      note: `Hot: up to ${value} °C on ${hot.join(", ")}.`,
    };
  }
  if (peak >= HEAT.lowC) {
    const warm = usable.filter((d) => d.tempMaxC >= HEAT.lowC).map((d) => d.date);
    return {
      kind: "heat",
      level: "low",
      value,
      unit: "°C",
      dates: warm,
      note: `Warm: up to ${value} °C, just under the ${HEAT.moderateC} °C heat-stress line.`,
    };
  }
  return { kind: "heat", level: "none", value, unit: "°C", dates: [], note: `No heat risk: the highest maximum is ${value} °C.` };
}
