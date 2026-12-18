import type { Zone } from "../zones";
import type { CropCalendar, CropStage, SowingWindow } from "./types";
import maize from "./maize.json";
import tomato from "./tomato.json";
import rice from "./rice.json";
import cassava from "./cassava.json";
import yam from "./yam.json";
import sorghum from "./sorghum.json";
import millet from "./millet.json";
import groundnut from "./groundnut.json";

export type { CropCalendar, CropStage, SowingWindow } from "./types";

// Add new crops here as their JSON files are written.
const CALENDARS: Record<string, CropCalendar> = {
  maize: maize as CropCalendar,
  tomato: tomato as CropCalendar,
  rice: rice as CropCalendar,
  cassava: cassava as CropCalendar,
  yam: yam as CropCalendar,
  sorghum: sorghum as CropCalendar,
  millet: millet as CropCalendar,
  groundnut: groundnut as CropCalendar,
};

const MS_PER_DAY = 86_400_000;

// Dates are "YYYY-MM-DD" strings, treated as UTC calendar days.
function parseDate(date: string): Date {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${date}`);
  return d;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  return formatDate(new Date(parseDate(date).getTime() + days * MS_PER_DAY));
}

function daysBetween(from: string, to: string): number {
  return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / MS_PER_DAY);
}

export function listCrops(): CropCalendar[] {
  return Object.values(CALENDARS);
}

export function getCalendar(crop: string): CropCalendar | null {
  return CALENDARS[crop.trim().toLowerCase()] ?? null;
}

function inWindow(date: string, w: SowingWindow): boolean {
  const md = date.slice(5); // "MM-DD"
  if (w.start <= w.end) return md >= w.start && md <= w.end;
  // Window wraps the new year, e.g. 11-01 to 01-31.
  return md >= w.start || md <= w.end;
}

export type InSeasonCrop = {
  crop: string;
  displayName: string;
  window: SowingWindow;
  requiresIrrigation: boolean;
  draft: boolean;
};

// Every sowing window that includes `date` for the given zone. A crop can
// appear twice if a rain-fed and an irrigated window both match.
export function getCropsInSeason(zone: Zone, date: string): InSeasonCrop[] {
  const results: InSeasonCrop[] = [];
  for (const cal of listCrops()) {
    for (const window of cal.zones[zone].sowingWindows) {
      if (!inWindow(date, window)) continue;
      results.push({
        crop: cal.crop,
        displayName: cal.displayName,
        window,
        requiresIrrigation: window.requiresIrrigation === true,
        draft: cal.status !== "reviewed",
      });
    }
  }
  return results;
}

export function getHarvestWindow(
  crop: string,
  zone: Zone,
  plantedOn: string,
): { earliest: string; latest: string } | null {
  const cal = getCalendar(crop);
  if (!cal) return null;
  const { min, max } = cal.zones[zone].daysToHarvest;
  return { earliest: addDays(plantedOn, min), latest: addDays(plantedOn, max) };
}

export type StageStatus = {
  daysAfterPlanting: number;
  stage: CropStage | null; // null if not planted yet or past the last stage
  nextStage: CropStage | null;
  daysToNextStage: number | null;
};

export function getCurrentStage(
  crop: string,
  plantedOn: string,
  today: string,
): StageStatus | null {
  const cal = getCalendar(crop);
  if (!cal) return null;

  const dap = daysBetween(plantedOn, today);
  const stage = cal.stages.find((s) => dap >= s.startDay && dap <= s.endDay) ?? null;
  const nextStage = cal.stages.find((s) => s.startDay > dap) ?? null;

  return {
    daysAfterPlanting: dap,
    stage,
    nextStage,
    daysToNextStage: nextStage ? nextStage.startDay - dap : null,
  };
}
