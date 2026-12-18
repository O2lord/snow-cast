// The daily alert job: for every planting on a Discord-registered farm, read the farm's own 7-day forecast through
// lib/advice.ts and send ONE direct message per person with the urgent warnings that are new.
//
// What counts as an alert, on purpose narrow:
//   - Only the advice codes in ALERT_CODES (a warning that needs action soon). Info and "watch" items are never pushed;
//     they stay in /mycrops and in the chat tools. FERT_DELAY is left out: it only matters if the farmer planned to
//     apply fertilizer, which is not worth a message on its own.
//   - The same code for the same planting is not sent again for REPEAT_DAYS days, so one dry spell is one message,
//     not one a day for a week. alerts_sent (supabase/schema.sql) is the memory of what was sent.
//   - Every alert is graded from the crop calendar, which is still a draft until an agronomist reviews it. The
//     message says so, the same way the website does.
//
// Safety rules the job keeps:
//   - A row in alerts_sent is claimed BEFORE the message is sent (the unique key makes a second run the same day claim
//     nothing), and released if the send fails, so a failed message is retried next run and a sent one is never repeated.
//   - A farm whose forecast cannot be fetched is skipped, never treated as "no warnings".
//   - The result holds counts only: no farm names, places or Discord IDs.
//
// Delivery is Discord only for now: farms registered on the website or through Claude have no channel to push to.
// Plain fetch to PostgREST and to Discord's REST API (no discord.js, so it runs in a Next.js route). Server side only.

import { getAdvice, type AdviceItem } from "./advice";
import { todayInLagos } from "./dates";
import type { Farmer, Planting } from "./farmers";
import { makeRequest } from "./hazard-snapshots";
import type { SupabaseConfig } from "./supabase-store";
import { getForecast, type Forecast } from "./weather";

// Warning-level advice codes worth a message (see lib/advice.ts).
export const ALERT_CODES: ReadonlySet<string> = new Set(["HARVEST_BEFORE_RAIN", "DRY_SPELL", "HEAT_STRESS"]);

// The same code for the same planting is sent at most once in this many days (today counts as day one).
export const REPEAT_DAYS = 3;

const DISCORD_LIMIT = 1900; // Discord refuses messages over 2000 characters

export type AlertTarget = { farm: Farmer; plantings: Planting[] };
export type SentKey = { farmerId: string; plantingId: string; code: string };

export interface AlertStore {
  // Discord farms that have at least one planting.
  listTargets(): Promise<AlertTarget[]>;
  // Alerts already sent on or after `sinceDay` (YYYY-MM-DD).
  recentAlerts(sinceDay: string): Promise<SentKey[]>;
  // Mark these as sent on `day`. Returns only the ones newly marked: a key already marked (another run, the same day)
  // is left out, and the caller must not send it.
  claim(keys: SentKey[], day: string): Promise<SentKey[]>;
  // Undo a claim whose message could not be sent.
  release(keys: SentKey[], day: string): Promise<void>;
}

export type SendResult = { ok: true } | { ok: false; reason: string; blocked?: boolean };

export interface AlertSender {
  send(discordUserId: string, text: string): Promise<SendResult>;
}

export type AlertSummary = {
  dryRun: boolean;
  farms: number; // Discord farms with a planting that were looked at
  people: number; // people with at least one new alert
  alerts: number; // new alerts (sent, or that would be sent on a dry run)
  repeatsSkipped: number; // alerts left out because the same one went out in the last REPEAT_DAYS days
  forecastFailures: number; // farms skipped because their forecast could not be fetched
  sendFailures: number; // messages that could not be sent (their alerts are retried next run)
  blocked: number; // of those, people whose Discord settings do not allow a message from the bot
  byCode: Record<string, number>;
  // Dry run only: up to five different advice sentences that would go out, with no farm, crop or person attached.
  sampleLines?: string[];
};

export type AlertDeps = {
  store: AlertStore;
  sender: AlertSender;
  fetchForecast?: (lat: number, lon: number) => Promise<Forecast>;
  today?: () => string; // YYYY-MM-DD, default today in Nigeria
  dryRun?: boolean; // find the alerts and count them, but send and record nothing
  pauseMs?: number; // wait between messages (default 250)
};

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

function dayBefore(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const keyOf = (k: SentKey) => `${k.farmerId}|${k.plantingId}|${k.code}`;

type Section = {
  farmName: string;
  crop: string;
  draft: boolean;
  items: { item: AdviceItem; key: SentKey }[];
};

// One person's message: a heading per farm and crop, the new warnings under it, and the draft note once at the end.
export function formatAlertMessage(day: string, sections: Section[]): string {
  const head = `**Sowcast weather alert** (${day})`;
  const tail = sections.some((s) => s.draft)
    ? "_The crop guidance is a draft that an agronomist has not reviewed yet. Check with your extension agent. `/mycrops` shows the full advice._"
    : "_`/mycrops` shows the full advice._";

  const blocks = sections.map((s) => `**${s.farmName}: ${s.crop}**\n${s.items.map((i) => `⚠️ ${i.item.message}`).join("\n")}`);
  let body = blocks.join("\n\n");
  const room = DISCORD_LIMIT - head.length - tail.length - 8;
  if (body.length > room) {
    // Keep whole blocks; say how many were left out rather than cutting a sentence in half.
    const kept: string[] = [];
    let used = 0;
    for (const b of blocks) {
      if (used + b.length + 2 > room - 60) break;
      kept.push(b);
      used += b.length + 2;
    }
    const left = blocks.length - kept.length;
    body = `${kept.join("\n\n")}\n\n…and ${left} more. Use \`/mycrops\` to see everything.`;
  }
  return `${head}\n\n${body}\n\n${tail}`;
}

export async function runDailyAlerts(deps: AlertDeps): Promise<AlertSummary> {
  const getFc = deps.fetchForecast ?? getForecast;
  const day = (deps.today ?? (() => todayInLagos()))();
  const dryRun = deps.dryRun === true;
  const pauseMs = deps.pauseMs ?? 250;

  const summary: AlertSummary = {
    dryRun,
    farms: 0,
    people: 0,
    alerts: 0,
    repeatsSkipped: 0,
    forecastFailures: 0,
    sendFailures: 0,
    blocked: 0,
    byCode: {},
  };
  const samples = new Set<string>();

  const targets = await deps.store.listTargets();
  const recent = new Set((await deps.store.recentAlerts(dayBefore(day, REPEAT_DAYS - 1))).map(keyOf));

  // Farms close together share one forecast (coordinates rounded to about 1 km).
  const forecasts = new Map<string, Forecast | null>();
  async function forecastFor(farm: Farmer): Promise<Forecast | null> {
    const k = `${farm.lat.toFixed(2)},${farm.lon.toFixed(2)}`;
    if (forecasts.has(k)) return forecasts.get(k) ?? null;
    let fc: Forecast | null = null;
    try {
      fc = await getFc(farm.lat, farm.lon);
    } catch {
      fc = null;
    }
    forecasts.set(k, fc);
    return fc;
  }

  // New alerts grouped by person, so a person with several farms gets one message.
  const byPerson = new Map<string, Section[]>();

  for (const { farm, plantings } of targets) {
    if (plantings.length === 0) continue;
    summary.farms++;
    const forecast = await forecastFor(farm);
    if (!forecast) {
      summary.forecastFailures++;
      continue;
    }
    for (const p of plantings) {
      const advice = getAdvice({
        crop: p.crop,
        zone: farm.zone,
        plantedOn: p.plantedOn,
        today: day,
        forecast,
        irrigated: p.irrigated,
      });
      const fresh: Section["items"] = [];
      for (const item of advice.items) {
        if (item.severity !== "warning" || !ALERT_CODES.has(item.code)) continue;
        const key: SentKey = { farmerId: farm.id, plantingId: p.id, code: item.code };
        if (recent.has(keyOf(key))) {
          summary.repeatsSkipped++;
          continue;
        }
        fresh.push({ item, key });
      }
      if (fresh.length === 0) continue;
      const sections = byPerson.get(farm.externalId) ?? [];
      sections.push({
        farmName: farm.name ?? "Your farm",
        crop: advice.displayName,
        draft: advice.calendarIsDraft,
        items: fresh,
      });
      byPerson.set(farm.externalId, sections);
    }
  }

  for (const [discordUserId, sections] of byPerson) {
    const keys = sections.flatMap((s) => s.items.map((i) => i.key));

    if (dryRun) {
      summary.people++;
      summary.alerts += keys.length;
      for (const s of sections)
        for (const i of s.items) {
          summary.byCode[i.key.code] = (summary.byCode[i.key.code] ?? 0) + 1;
          if (samples.size < 5) samples.add(i.item.message);
        }
      continue;
    }

    // Claim first. Anything another run already claimed today is dropped, so two overlapping runs never double-send.
    const claimed = await deps.store.claim(keys, day);
    const mine = new Set(claimed.map(keyOf));
    const kept = sections
      .map((s) => ({ ...s, items: s.items.filter((i) => mine.has(keyOf(i.key))) }))
      .filter((s) => s.items.length > 0);
    if (kept.length === 0) continue;

    const result = await deps.sender.send(discordUserId, formatAlertMessage(day, kept));
    if (!result.ok) {
      await deps.store.release(claimed, day); // nothing reached them, so tomorrow's run may try again
      summary.sendFailures++;
      if (result.blocked) summary.blocked++;
      continue;
    }
    summary.people++;
    summary.alerts += claimed.length;
    for (const k of claimed) summary.byCode[k.code] = (summary.byCode[k.code] ?? 0) + 1;
    await wait(pauseMs);
  }

  if (dryRun) summary.sampleLines = [...samples];
  return summary;
}

// ---- stores and sender ----

type FarmRow = {
  id: string;
  channel: Farmer["channel"];
  external_id: string;
  name: string | null;
  lat: number;
  lon: number;
  zone: Farmer["zone"];
  created_at: string;
  updated_at?: string;
  plantings: { id: string; farmer_id: string; crop: string; planted_on: string; irrigated: boolean; created_at: string }[];
};

export function createSupabaseAlertStore(config: SupabaseConfig): AlertStore {
  const request = makeRequest(config);
  const enc = encodeURIComponent;

  return {
    async listTargets() {
      const out: AlertTarget[] = [];
      const page = 500;
      for (let offset = 0; ; offset += page) {
        // plantings!inner: only farms that have at least one planting.
        const rows = await request<FarmRow[]>(
          `farmers?select=id,channel,external_id,name,lat,lon,zone,created_at,updated_at,plantings!inner(id,farmer_id,crop,planted_on,irrigated,created_at)&channel=eq.discord&order=id&limit=${page}&offset=${offset}`,
        );
        for (const r of rows) {
          out.push({
            farm: {
              id: r.id,
              channel: r.channel,
              externalId: r.external_id,
              name: r.name,
              lat: r.lat,
              lon: r.lon,
              zone: r.zone,
              createdAt: r.created_at,
              updatedAt: r.updated_at ?? r.created_at,
            },
            plantings: r.plantings.map((p) => ({
              id: p.id,
              farmerId: p.farmer_id,
              crop: p.crop,
              plantedOn: p.planted_on,
              irrigated: p.irrigated,
              createdAt: p.created_at,
            })),
          });
        }
        if (rows.length < page) return out;
      }
    },

    async recentAlerts(sinceDay) {
      const out: SentKey[] = [];
      const page = 1000;
      for (let offset = 0; ; offset += page) {
        const rows = await request<{ farmer_id: string; planting_id: string | null; code: string }[]>(
          `alerts_sent?select=farmer_id,planting_id,code&sent_on=gte.${enc(sinceDay)}&order=id&limit=${page}&offset=${offset}`,
        );
        for (const r of rows) if (r.planting_id) out.push({ farmerId: r.farmer_id, plantingId: r.planting_id, code: r.code });
        if (rows.length < page) return out;
      }
    },

    async claim(keys, day) {
      if (keys.length === 0) return [];
      const rows = await request<{ farmer_id: string; planting_id: string; code: string }[]>(
        "alerts_sent?on_conflict=farmer_id,planting_id,code,sent_on",
        {
          method: "POST",
          body: keys.map((k) => ({ farmer_id: k.farmerId, planting_id: k.plantingId, code: k.code, sent_on: day })),
          // ignore-duplicates + return=representation: only the rows that were really inserted come back.
          prefer: "resolution=ignore-duplicates,return=representation",
        },
      );
      return rows.map((r) => ({ farmerId: r.farmer_id, plantingId: r.planting_id, code: r.code }));
    },

    async release(keys, day) {
      for (const k of keys) {
        await request(
          `alerts_sent?farmer_id=eq.${enc(k.farmerId)}&planting_id=eq.${enc(k.plantingId)}&code=eq.${enc(k.code)}&sent_on=eq.${enc(day)}`,
          { method: "DELETE", prefer: "return=minimal" },
        );
      }
    },
  };
}

const DISCORD_API = "https://discord.com/api/v10";

// A direct message from the bot. Discord answers code 50007 when the person does not accept messages from the bot.
export function createDiscordSender(token: string, doFetch: typeof fetch = fetch): AlertSender {
  const dmChannels = new Map<string, string>();

  async function call(path: string, body: unknown): Promise<Response> {
    const init = {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    };
    let res = await doFetch(`${DISCORD_API}${path}`, init);
    if (res.status === 429) {
      // Rate limited: wait the time Discord asks for (at most 5 seconds) and try once more.
      const info = (await res.json().catch(() => null)) as { retry_after?: number } | null;
      await wait(Math.min(5000, Math.ceil((info?.retry_after ?? 1) * 1000)));
      res = await doFetch(`${DISCORD_API}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
    }
    return res;
  }

  return {
    async send(userId, text) {
      try {
        let channelId = dmChannels.get(userId);
        if (!channelId) {
          const res = await call("/users/@me/channels", { recipient_id: userId });
          if (!res.ok) return { ok: false, reason: `Discord ${res.status} opening a direct message`, blocked: res.status === 403 };
          channelId = ((await res.json()) as { id: string }).id;
          dmChannels.set(userId, channelId);
        }
        // allowed_mentions: nothing in the text can ping anyone.
        const res = await call(`/channels/${channelId}/messages`, { content: text, allowed_mentions: { parse: [] } });
        if (res.ok) return { ok: true };
        const err = (await res.json().catch(() => null)) as { code?: number } | null;
        return { ok: false, reason: `Discord ${res.status} sending a message`, blocked: err?.code === 50007 };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : "unknown error" };
      }
    },
  };
}

// The Supabase store and the Discord sender from the environment. No in-memory fallback: a job that records nothing
// would repeat itself. A dry run needs no bot token (nothing is sent), so it gets a sender that always refuses.
export function alertDepsFromEnv(
  env: Record<string, string | undefined> = process.env,
  opts: { dryRun?: boolean } = {},
): Pick<AlertDeps, "store" | "sender"> {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  const token = env.DISCORD_TOKEN;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set to run the alert job.");
  const store = createSupabaseAlertStore({ url, key });
  if (opts.dryRun) return { store, sender: { send: async () => ({ ok: false, reason: "dry run" }) } };
  if (!token) throw new Error("DISCORD_TOKEN must be set to send alerts.");
  return { store, sender: createDiscordSender(token) };
}
