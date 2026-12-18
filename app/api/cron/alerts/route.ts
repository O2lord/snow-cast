import { timingSafeEqual } from "node:crypto";
import { connection, type NextRequest } from "next/server";
import { alertDepsFromEnv, runDailyAlerts } from "@/lib/alerts";

// One forecast per distinct farm location, then one direct message per person: seconds for a pilot, a minute or two later.
export const maxDuration = 300;

/**
 * GET /api/cron/alerts: send each Discord-registered farmer ONE message with the urgent warnings for their crops
 * that are new (see lib/alerts.ts for exactly what counts). Meant to be called once a day, early in the morning in
 * Nigeria, by a scheduler (Vercel Cron, or `curl -H "Authorization: Bearer $CRON_SECRET" https://<your site>/api/cron/alerts`).
 *
 * Needs the header `Authorization: Bearer <CRON_SECRET>`. With CRON_SECRET unset the route refuses every call.
 * It sends nothing unless ALERTS_ENABLED is "true" (the answer then says it was skipped), so a first deploy cannot
 * message real farmers by surprise. Add `?dry=1` to see what it WOULD send: counts and a few advice sentences, with
 * nothing sent or recorded. A dry run works with ALERTS_ENABLED unset. The answer is counts only, never names or places.
 */
export async function GET(request: NextRequest) {
  await connection();
  const noStore = { "Cache-Control": "no-store" };

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json({ error: "CRON_SECRET is not set on the server." }, { status: 503, headers: noStore });
  }
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Not allowed." }, { status: 401, headers: noStore });
  }

  const dryRun = request.nextUrl.searchParams.get("dry") === "1";
  if (!dryRun && process.env.ALERTS_ENABLED?.trim().toLowerCase() !== "true") {
    return Response.json(
      { ok: true, skipped: "ALERTS_ENABLED is not true, so no alerts were sent. Add ?dry=1 to see what would be sent." },
      { headers: noStore },
    );
  }

  try {
    const summary = await runDailyAlerts({ ...alertDepsFromEnv(process.env, { dryRun }), dryRun });
    // Every farm's forecast failing means nothing could be checked: say so with a 502 so the scheduler shows a failed run.
    const status = summary.farms > 0 && summary.forecastFailures === summary.farms ? 502 : 200;
    if (summary.forecastFailures > 0 || summary.sendFailures > 0) {
      console.error("[alerts] forecast failures:", summary.forecastFailures, "send failures:", summary.sendFailures, "blocked:", summary.blocked);
    }
    return Response.json({ ok: status === 200, ...summary }, { status, headers: noStore });
  } catch (e) {
    console.error("[alerts] job failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "The alert job failed." }, { status: 500, headers: noStore });
  }
}
