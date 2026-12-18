// Hazard engine entry point: grade one place's 7-day forecast for heat, heavy rain and dry spell.
// Pure, no network. The thresholds live in heat.ts, rain.ts and dryspell.ts and are built from THRESHOLDS in
// lib/weather.ts, so a hazard level and an advice flag cannot drift apart.

import type { DailyForecast } from "../weather";
import { assessDrySpell } from "./dryspell";
import { assessHeat } from "./heat";
import { assessRain } from "./rain";
import { maxLevel, type HazardAssessment } from "./types";

export * from "./types";
export { HEAT } from "./heat";
export { RAIN } from "./rain";
export { DRYSPELL } from "./dryspell";

// Returns null when the forecast has no usable temperatures (empty, or all missing). Missing data must not be stored
// as "no risk": a place with no reading should show as "no data".
export function assessHazards(days: DailyForecast[]): HazardAssessment | null {
  if (!days.some((d) => Number.isFinite(d.tempMaxC))) return null;
  const heat = assessHeat(days);
  const rain = assessRain(days);
  const dryspell = assessDrySpell(days);
  return { heat, rain, dryspell, overall: maxLevel([heat.level, rain.level, dryspell.level]) };
}
