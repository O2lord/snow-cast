// Runs one of the scheduled jobs directly, with no web server in between. Meant for a Railway cron service:
//
//   npx tsx scripts/run-cron.ts hazards      (every 6 hours:  0 */6 * * *)
//   npx tsx scripts/run-cron.ts alerts       (daily 05:00 UTC: 0 5 * * *)
//   npx tsx scripts/run-cron.ts alerts --dry (shows what WOULD be sent; sends and records nothing)
//
// Why not call /api/cron/* over HTTP? On Netlify a function times out after 10 seconds (26 at most), and both jobs can
// take a minute or more. This does the same work as those routes (same lib/ code, same ALERTS_ENABLED rule) and exits
// with a non-zero code when a route would have answered 502 or 500, so the scheduler shows the run as failed.
//
// Locally:  npx tsx --env-file=.env scripts/run-cron.ts hazards
// Needs: SUPABASE_URL and SUPABASE_SERVICE_KEY. Alerts also need DISCORD_TOKEN (not for --dry) and ALERTS_ENABLED=true.
// Optional: HAZARD_PAUSE_MS, the wait between Open-Meteo requests (default 7000).

import { alertDepsFromEnv, runDailyAlerts } from "../lib/alerts";
import { hazardStoreFromEnv, runHazardSnapshot } from "../lib/hazard-snapshots";
import { getDailyForPoints } from "../lib/weather";

// Open-Meteo's free tier counts each location in a request as a call, about 600 a minute. 50 places every 7 seconds is
// roughly 430 a minute, under that limit; the whole run takes under two minutes, which is fine for a cron service.
const DEFAULT_HAZARD_PAUSE_MS = 7000;

// A request that fails (a dropped connection, a 429, a 5xx) is tried again after a wait: 10 s, then 30 s, then 60 s.
const RETRY_WAITS_MS = [10_000, 30_000, 60_000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const fetchDailyWithRetry: typeof getDailyForPoints = async (points) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getDailyForPoints(points);
    } catch (e) {
      if (attempt >= RETRY_WAITS_MS.length) throw e;
      const reason = e instanceof Error ? e.message : "unknown error";
      console.error(`[hazards] request failed (${reason}), retry ${attempt + 1} of ${RETRY_WAITS_MS.length} in ${RETRY_WAITS_MS[attempt] / 1000}s`);
      await sleep(RETRY_WAITS_MS[attempt]);
    }
  }
};

async function hazards(): Promise<number> {
  const envPause = Number(process.env.HAZARD_PAUSE_MS);
  const pauseMs = Number.isFinite(envPause) && envPause >= 0 && process.env.HAZARD_PAUSE_MS ? envPause : DEFAULT_HAZARD_PAUSE_MS;
  const summary = await runHazardSnapshot({ store: hazardStoreFromEnv(), pauseMs, fetchDaily: fetchDailyWithRetry });
  if (summary.failedBatches > 0) console.error("[hazards] batches failed:", summary.failedBatches, summary.errors.join(" | "));
  // Same rule as the route: every batch failing means nothing was refreshed.
  const failed = summary.places > 0 && summary.written === 0 && summary.noData < summary.places;
  console.log("[hazards]", JSON.stringify({ ok: !failed, ...summary }));
  return failed ? 1 : 0;
}

async function alerts(dryRun: boolean): Promise<number> {
  if (!dryRun && process.env.ALERTS_ENABLED?.trim().toLowerCase() !== "true") {
    console.log("[alerts] skipped: ALERTS_ENABLED is not true, so no alerts were sent. Use --dry to see what would be sent.");
    return 0;
  }
  const summary = await runDailyAlerts({ ...alertDepsFromEnv(process.env, { dryRun }), dryRun });
  if (summary.forecastFailures > 0 || summary.sendFailures > 0) {
    console.error("[alerts] forecast failures:", summary.forecastFailures, "send failures:", summary.sendFailures, "blocked:", summary.blocked);
  }
  const failed = summary.farms > 0 && summary.forecastFailures === summary.farms;
  console.log("[alerts]", JSON.stringify({ ok: !failed, ...summary }));
  return failed ? 1 : 0;
}

async function main(): Promise<number> {
  const [job, ...flags] = process.argv.slice(2);
  if (job === "hazards") return hazards();
  if (job === "alerts") return alerts(flags.includes("--dry"));
  console.error("Usage: npx tsx scripts/run-cron.ts <hazards|alerts> [--dry]");
  return 2;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error("Cron job failed:", e instanceof Error ? e.message : "unknown error");
    process.exit(1);
  });
