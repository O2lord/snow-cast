// Advice rules: combine the weather flags with a crop's growth stage.
// Pure function, no network or framework imports, so the MCP route, the Discord bot
// and the alert job can all call it. Nothing here gives fertilizer rates, on purpose.
//
// The key idea: a weather flag only matters in relation to what is growing.
// A dry spell in Kano in December means nothing for a farmer with nothing planted,
// and a dry spell during flowering matters a lot, so the same flag gets different advice.

import { getCalendar, getCurrentStage, getHarvestWindow } from "./crops";
import type { CropStage } from "./crops";
import type { Zone } from "./zones";
import type { Forecast } from "./weather";

export type Severity = "warning" | "watch" | "info";

export type AdviceItem = {
  // Stable code, so the alert job can dedupe ("alerts_sent") and tests can check for it.
  code: string;
  severity: Severity;
  message: string; // plain language, written for a farmer
  dates?: string[];
};

export type AdviceInput = {
  crop: string;
  zone: Zone;
  plantedOn: string; // YYYY-MM-DD
  today: string; // YYYY-MM-DD
  forecast: Forecast;
  // True if the farmer waters the crop (irrigation or fadama), so rain gaps are not the main risk.
  irrigated?: boolean;
};

export type AdviceStatus = "growing" | "not_planted_yet" | "past_expected_harvest" | "unknown_crop";

export type Advice = {
  crop: string;
  displayName: string;
  status: AdviceStatus;
  daysAfterPlanting: number | null;
  stage: { id: string; name: string } | null;
  nextStage: { id: string; name: string; daysAway: number } | null;
  harvestWindow: { earliest: string; latest: string } | null;
  calendarIsDraft: boolean;
  stageActions: string[]; // what to do in this stage, straight from the crop calendar
  items: AdviceItem[]; // weather-driven advice, most urgent first
};

const SEVERITY_RANK: Record<Severity, number> = { warning: 0, watch: 1, info: 2 };

function dateList(dates: string[]): string {
  return dates.join(", ");
}

export function getAdvice(input: AdviceInput): Advice {
  const cal = getCalendar(input.crop);

  if (!cal) {
    return {
      crop: input.crop,
      displayName: input.crop,
      status: "unknown_crop",
      daysAfterPlanting: null,
      stage: null,
      nextStage: null,
      harvestWindow: null,
      calendarIsDraft: false,
      stageActions: [],
      items: [
        {
          code: "UNKNOWN_CROP",
          severity: "info",
          message: `There is no crop calendar for "${input.crop}" yet, so no stage advice can be given.`,
        },
      ],
    };
  }

  const status = getCurrentStage(cal.crop, input.plantedOn, input.today);
  // getCurrentStage only returns null for an unknown crop, which was handled above.
  const dap = status?.daysAfterPlanting ?? 0;
  const lastStage = cal.stages[cal.stages.length - 1];
  const calendarIsDraft = cal.status !== "reviewed";
  const harvestWindow = getHarvestWindow(cal.crop, input.zone, input.plantedOn);

  const base = {
    crop: cal.crop,
    displayName: cal.displayName,
    daysAfterPlanting: dap,
    harvestWindow,
    calendarIsDraft,
  };

  const draftItem: AdviceItem = {
    code: "DRAFT_CALENDAR",
    severity: "info",
    message:
      "These dates and tips are a draft that has not been reviewed by an agronomist yet. Use them as a guide and check with your extension agent.",
  };

  // Not planted yet: no weather rules apply.
  if (dap < 0) {
    return {
      ...base,
      status: "not_planted_yet",
      stage: null,
      nextStage: null,
      stageActions: [],
      items: [
        {
          code: "NOT_PLANTED_YET",
          severity: "info",
          message: `The planting date is ${-dap} day${-dap === 1 ? "" : "s"} away, so there is no growth stage to advise on yet.`,
        },
        ...(calendarIsDraft ? [draftItem] : []),
      ],
    };
  }

  const pastHarvest = status?.stage === null && dap > lastStage.endDay;
  // Past the last stage, treat the crop as still at harvest.
  const stage: CropStage = status?.stage ?? lastStage;
  const atHarvest = stage.id === lastStage.id;

  const f = input.forecast.flags;
  const heavy = f.heavyRainDays;
  const hot = f.heatStressDays;
  const dry = f.drySpell;
  const irrigated = input.irrigated === true;
  const items: AdviceItem[] = [];

  if (pastHarvest) {
    items.push({
      code: "PAST_HARVEST_WINDOW",
      severity: "watch",
      message:
        "This crop is past its expected harvest period. If it is not harvested yet, check whether it is ready and harvest soon, since quality drops the longer it stays.",
    });
  }

  // Heavy rain.
  if (heavy.length > 0) {
    if (atHarvest) {
      items.push({
        code: "HARVEST_BEFORE_RAIN",
        severity: "warning",
        message: `Heavy rain is forecast on ${dateList(heavy)}. If the crop is ready, harvest and dry it before then, and keep harvested produce covered and off wet ground.`,
        dates: heavy,
      });
    } else {
      items.push({
        code: "HEAVY_RAIN",
        severity: "watch",
        message: `Heavy rain is forecast on ${dateList(heavy)}. Check your field afterwards for flooding or washed-away soil.`,
        dates: heavy,
      });
    }
    if (stage.fertilizerWindow) {
      items.push({
        code: "FERT_DELAY",
        severity: "warning",
        message: `Heavy rain is forecast on ${dateList(heavy)}. If you plan to apply fertilizer, wait until the rain has passed, or it can be washed away.`,
        dates: heavy,
      });
    }
  }

  // Dry spell: the advice depends on the stage and on whether the farmer can water.
  if (dry) {
    const span = `${dry.days} days from ${dry.startDate}`;
    if (atHarvest) {
      items.push({
        code: "GOOD_HARVEST_WEATHER",
        severity: "info",
        message: `Dry weather is forecast for ${span}. That is good for harvesting and drying.`,
      });
    } else if (irrigated) {
      if (stage.moistureCritical) {
        items.push({
          code: "IRRIGATE",
          severity: "watch",
          message: `No rain is forecast for ${span}, and this stage is sensitive to water shortage. Keep your watering steady and do not let the soil dry out.`,
        });
      }
    } else if (stage.moistureCritical) {
      items.push({
        code: "DRY_SPELL",
        severity: "warning",
        message: `No rain is forecast for ${span}, and this stage is sensitive to water shortage. If you can irrigate or water by hand, do it. Mulching helps keep moisture in the soil.`,
        dates: [dry.startDate],
      });
    } else {
      items.push({
        code: "DRY_SPELL_MILD",
        severity: "info",
        message: `No significant rain is forecast for ${span}. This stage is less sensitive to dry weather, but watch young plants for wilting.`,
        dates: [dry.startDate],
      });
    }
  }

  // Heat.
  if (hot.length > 0) {
    if (stage.moistureCritical && !atHarvest) {
      items.push({
        code: "HEAT_STRESS",
        severity: "warning",
        message: `Very hot days are forecast on ${dateList(hot)} during a water-sensitive stage. If you can water, do it early in the morning or in the evening.`,
        dates: hot,
      });
    } else if (!atHarvest) {
      items.push({
        code: "HEAT_NOTE",
        severity: "info",
        message: `Hot days are forecast on ${dateList(hot)}. Watch the plants for wilting.`,
        dates: hot,
      });
    }
  }

  // Fertilizer window, only when the weather does not argue against it.
  if (stage.fertilizerWindow && heavy.length === 0) {
    if (dry && !irrigated) {
      items.push({
        code: "FERT_WAIT_DRY",
        severity: "watch",
        message:
          "Fertilizer put on dry soil can be wasted or burn young plants. If you plan to apply it, wait for rain or water the field first.",
      });
    } else {
      items.push({
        code: "FERT_WINDOW",
        severity: "info",
        message:
          "This is a good stage for fertilizer, if you plan to use it, and no heavy rain is forecast this week. Apply when the soil is moist, and follow the rate on the product label or from your extension agent.",
      });
    }
  }

  // Heads-up for a sensitive stage coming soon.
  const next = status?.nextStage ?? null;
  const daysToNext = status?.daysToNextStage ?? null;
  if (next && daysToNext !== null && daysToNext <= 7) {
    items.push({
      code: "NEXT_STAGE",
      severity: "info",
      message: `${next.name} starts in about ${daysToNext} day${daysToNext === 1 ? "" : "s"}.${
        next.moistureCritical ? " That stage is sensitive to water shortage, so plan for water." : ""
      }`,
    });
  }

  if (calendarIsDraft) items.push(draftItem);

  items.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  return {
    ...base,
    status: pastHarvest ? "past_expected_harvest" : "growing",
    stage: { id: stage.id, name: stage.name },
    nextStage: next && daysToNext !== null ? { id: next.id, name: next.name, daysAway: daysToNext } : null,
    stageActions: pastHarvest ? [] : stage.actions,
    items,
  };
}
