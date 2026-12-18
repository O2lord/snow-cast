// Shapes of what the dashboard gets back from /api/farmer/<tool>. Type-only imports, so no server code reaches the browser.

import type { Advice } from "@/lib/advice";
import type { DailyForecast, WeatherFlags } from "@/lib/weather";

export type CropOption = { crop: string; displayName: string };

export type ForecastResult = {
  location: string;
  zoneLabel: string;
  summary: string[];
  flags: WeatherFlags;
  days: DailyForecast[];
};

export type PlantingAdvice = { plantingId?: string; plantedOn: string } & Advice;
export type AdviceResult = { advice: PlantingAdvice[] };

export type SeasonCrop = { crop: string; name: string; window: string; sowBetween: string };
export type SeasonResult = {
  zoneLabel: string;
  date: string;
  rainFed: SeasonCrop[];
  needsIrrigation: SeasonCrop[];
  notes: string[];
};

// What the write tools return. Only the parts the dashboard shows.
export type WriteResult = { message?: string; warnings?: string[]; farmer_id?: string; farm?: string };
