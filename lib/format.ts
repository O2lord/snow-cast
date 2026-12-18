// Turns tool results into short chat messages (Discord markdown) for the slash commands.
// Pure functions: no network, no Discord imports, so they are easy to check from a script.
// Free-text chat does not use these: the model writes its own reply from the raw tool results.

import type { Advice, Severity } from "./advice";
import type { DailyForecast } from "./weather";

export const DISCORD_MESSAGE_LIMIT = 2000;

const SEVERITY_ICON: Record<Severity, string> = { warning: "⚠️", watch: "👀", info: "ℹ️" };

function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- result shapes (what lib/tools.ts returns) ----------

type ForecastResult = {
  location: string;
  zoneLabel?: string;
  summary: string[];
  days: DailyForecast[];
};

type SowEntry = { crop: string; name: string; window: string };
type CropsInSeasonResult = {
  location: string;
  zoneLabel?: string;
  date: string;
  rainFed: SowEntry[];
  needsIrrigation: SowEntry[];
  notes: string[];
};

type PlantingResult = {
  message: string;
  harvestWindow: { earliest: string; latest: string } | null;
  warnings: string[];
};

type AdviceEntry = Advice & { plantedOn: string; plantingId?: string };
type AdviceResult = { location: string; zoneLabel?: string; advice: AdviceEntry[] };

type FarmsResult = {
  farms: { name: string; zoneLabel?: string; isDefault: boolean; plantings: number }[];
  message: string;
};

// ---------- formatters ----------

export function formatForecast(r: ForecastResult): string {
  const lines = [`**Forecast for ${r.location}**${r.zoneLabel ? ` (${r.zoneLabel})` : ""}`];
  for (const s of r.summary) lines.push(`• ${s}`);
  lines.push("");
  for (const d of r.days.slice(0, 7)) {
    lines.push(
      `${dayLabel(d.date)}: ${Math.round(d.tempMaxC)}°C / ${Math.round(d.tempMinC)}°C, rain ${Math.round(d.rainMm)} mm (${Math.round(d.rainProbabilityPct)}%)`,
    );
  }
  return lines.join("\n");
}

function sowLine(c: SowEntry): string {
  return `• ${c.name}: ${c.window}`;
}

export function formatCropsInSeason(r: CropsInSeasonResult): string {
  const lines = [`**What can be sown around ${r.location} on ${dayLabel(r.date)}**${r.zoneLabel ? ` (${r.zoneLabel})` : ""}`];
  if (r.rainFed.length) {
    lines.push("", "Rain-fed:", ...r.rainFed.map(sowLine));
  }
  if (r.needsIrrigation.length) {
    lines.push("", "Needs irrigation or fadama:", ...r.needsIrrigation.map(sowLine));
  }
  if (r.notes.length) lines.push("", ...r.notes.map((n) => `_${n}_`));
  return lines.join("\n");
}

export function formatPlanting(r: PlantingResult): string {
  const lines = [`✅ ${r.message}`];
  if (r.harvestWindow) lines.push(`Expected harvest: ${r.harvestWindow.earliest} to ${r.harvestWindow.latest}.`);
  for (const w of r.warnings) lines.push(`⚠️ ${w}`);
  return lines.join("\n");
}

function formatOneAdvice(a: AdviceEntry): string {
  const name = titleCase(a.displayName);
  if (a.status === "unknown_crop") return `**${name}**\n${a.items.map((i) => i.message).join("\n")}`;

  const header =
    a.status === "not_planted_yet"
      ? `**${name}** (planting date ${a.plantedOn})`
      : `**${name}** planted ${a.plantedOn}${a.stage ? ` · ${a.stage.name}` : ""}${a.daysAfterPlanting !== null ? ` (day ${a.daysAfterPlanting})` : ""}`;
  const lines = [header];

  if (a.nextStage) lines.push(`Next: ${a.nextStage.name} in about ${a.nextStage.daysAway} days.`);
  if (a.harvestWindow) lines.push(`Expected harvest: ${a.harvestWindow.earliest} to ${a.harvestWindow.latest}.`);
  if (a.stageActions.length) lines.push("", "What to do now:", ...a.stageActions.map((s) => `• ${s}`));
  if (a.items.length) lines.push("", ...a.items.map((i) => `${SEVERITY_ICON[i.severity]} ${i.message}`));
  return lines.join("\n");
}

export function formatAdvice(r: AdviceResult): string {
  const head = `**Your crops near ${r.location}**${r.zoneLabel ? ` (${r.zoneLabel})` : ""}`;
  return [head, ...r.advice.map(formatOneAdvice)].join("\n\n");
}

export function formatFarms(r: FarmsResult): string {
  if (r.farms.length === 0) return "You have no farms yet. Use /register to add one.";
  const lines = [`**Your farms**`];
  for (const f of r.farms) {
    const crops = f.plantings === 1 ? "1 crop" : `${f.plantings} crops`;
    lines.push(`• ${f.name}${f.zoneLabel ? ` (${f.zoneLabel})` : ""}, ${crops}${f.isDefault ? " · default" : ""}`);
  }
  return lines.join("\n");
}

// Pick the right formatter for a tool result. Unknown tools fall back to plain JSON.
export function formatToolResult(toolName: string, result: unknown): string {
  switch (toolName) {
    case "get_forecast":
      return formatForecast(result as ForecastResult);
    case "get_crops_in_season":
      return formatCropsInSeason(result as CropsInSeasonResult);
    case "register_planting":
      return formatPlanting(result as PlantingResult);
    case "get_crop_stage_advice":
      return formatAdvice(result as AdviceResult);
    case "list_farms":
      return formatFarms(result as FarmsResult);
    case "update_planting":
      return formatPlanting(result as PlantingResult);
    case "update_farm":
    case "delete_farm":
    case "delete_planting":
      return `✅ ${(result as { message: string }).message}`;
    default:
      return "```json\n" + JSON.stringify(result, null, 2) + "\n```";
  }
}

// Discord rejects messages over 2000 characters. Split on line breaks where possible.
export function splitMessage(text: string, max: number = DISCORD_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trimEnd());
    current = "";
  };
  for (const line of text.split("\n")) {
    // A single very long line has to be cut.
    let rest = line;
    while (rest.length > max) {
      push();
      chunks.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    if (current.length + rest.length + 1 > max) push();
    current += (current ? "\n" : "") + rest;
  }
  push();
  return chunks.length ? chunks : [""];
}
