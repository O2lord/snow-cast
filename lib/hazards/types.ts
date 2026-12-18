// Hazard engine, shared types. A "hazard" is a weather risk for a PLACE (an LGA centre), graded from the 7-day forecast.
// This is different from lib/advice.ts, which asks "does this weather matter for THIS crop at THIS stage".
// Hazards ignore crops: they say how unusual the weather is, so a public map and the alert job can both use them.
//
// Plain TypeScript, no network and no framework imports, so the snapshot job, the alert job, the tools and the tests
// can all call it.

export type HazardKind = "heat" | "rain" | "dryspell";

export const HAZARD_KINDS: readonly HazardKind[] = ["heat", "rain", "dryspell"];

// "none" is a real answer: the forecast was read and nothing worrying is in it. Missing data is never "none" (see
// assessHazards, which returns null then).
export type HazardLevel = "none" | "low" | "moderate" | "high";

export const LEVEL_RANK: Record<HazardLevel, number> = { none: 0, low: 1, moderate: 2, high: 3 };

export function maxLevel(levels: HazardLevel[]): HazardLevel {
  return levels.reduce<HazardLevel>((worst, l) => (LEVEL_RANK[l] > LEVEL_RANK[worst] ? l : worst), "none");
}

export type HazardReading = {
  kind: HazardKind;
  level: HazardLevel;
  // The number the level was graded from: the hottest max temperature, the most rain in a day, or the longest dry run.
  value: number;
  unit: "°C" | "mm" | "days";
  // The days that put it at this level (empty for "none"). For a dry spell, the days of the run.
  dates: string[];
  // One plain sentence for a person. It states the number and the days, nothing more.
  note: string;
};

export type HazardAssessment = {
  heat: HazardReading;
  rain: HazardReading;
  dryspell: HazardReading;
  overall: HazardLevel; // the worst of the three
};
