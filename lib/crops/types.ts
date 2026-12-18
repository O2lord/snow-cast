import type { Zone } from "../zones";

// Days after planting (DAP). Stages are crop-level; sowing windows and
// days-to-harvest vary by zone.
export type CropStage = {
  id: string;
  name: string;
  startDay: number;
  endDay: number;
  // Plain-language actions for the farmer during this stage.
  actions: string[];
  // Flags the advice rules use, so rules stay data-driven.
  moistureCritical: boolean; // dry weather in this stage can hurt yield
  fertilizerWindow: boolean; // a good time to apply fertilizer (not before heavy rain)
};

export type SowingWindow = {
  label: string; // e.g. "First season"
  start: string; // "MM-DD"
  end: string; // "MM-DD"; if end is before start the window wraps into the next year (e.g. 11-01 to 01-31)
  // True for dry-season windows that only work with irrigation or fadama
  // (seasonally flooded river land). Omitted means rain-fed.
  requiresIrrigation?: boolean;
};

export type ZoneCalendar = {
  sowingWindows: SowingWindow[];
  daysToHarvest: { min: number; max: number };
};

export type CropCalendar = {
  crop: string; // id, e.g. "maize"
  displayName: string;
  // Every calendar is a draft until an agronomist or iLead's field team signs off.
  status: "draft" | "reviewed";
  reviewedBy: string | null;
  notes: string;
  stages: CropStage[];
  zones: Record<Zone, ZoneCalendar>;
};
