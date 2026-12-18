"use client";

import { useEffect, useState, type ReactNode } from "react";
import { callTool, formatDay, weekday } from "./api";
import type { ForecastResult } from "./types";
import type { DailyForecast } from "@/lib/weather";

export type ForecastState =
  | { status: "loading"; message?: string }
  | { status: "ready"; data: ForecastResult }
  | { status: "error"; message: string; retryLabel?: string };

const HEAVY_MM = 25; // matches THRESHOLDS.heavyRainMm in lib/weather.ts
const DRY_MM = 1; // matches THRESHOLDS.dryDayMm in lib/weather.ts
const RAIN_SCALE_MM = 30; // a rain bar is full height at this much rain
const RAIN_BAR_PX = 32;

// Mount this with a key that changes when the farm or its location changes, so it fetches again.
export function ForecastCard({ farmId, farmName }: { farmId: string; farmName: string }) {
  const [state, setState] = useState<ForecastState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void callTool<ForecastResult>("get_forecast", { farmer_id: farmId }).then((res) => {
      if (cancelled) return;
      setState(res.ok ? { status: "ready", data: res.data } : { status: "error", message: res.message });
    });
    return () => {
      cancelled = true;
    };
  }, [farmId, attempt]);

  function retry(): void {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }

  return <ForecastHero state={state} place={farmName} onRetry={retry} />;
}

// The indigo forecast panel itself, with no fetching. Used for a farm (ForecastCard) and for the visitor's own
// location on the home page (LocalForecast). `place` is shown as "7-day outlook · <place>".
export function ForecastHero({
  state,
  place,
  onRetry,
  backdrop,
}: {
  state: ForecastState;
  place: string;
  onRetry?: () => void;
  /** Something drawn behind the content, such as a map of the place (absolutely positioned, behind the text). */
  backdrop?: ReactNode;
}) {
  return (
    <section className="hero p-5 sm:p-8" aria-labelledby="forecast-heading" aria-busy={state.status === "loading"}>
      {backdrop}
      {state.status === "ready" ? (
        <Week data={state.data} farmName={place} />
      ) : (
        <div className="flex min-h-80 flex-col justify-between gap-6">
          <div className="max-w-xl">
            <p className="m-0 text-xs font-medium uppercase tracking-[0.14em] text-white/60">7-day outlook · {place}</p>
            <h2 id="forecast-heading" className="m-0 mt-2 font-display text-3xl font-bold sm:text-4xl">
              {state.status === "loading" ? "Reading the sky…" : "No forecast yet"}
            </h2>
            {state.status === "loading" && state.message && <p className="m-0 mt-3 text-white/75">{state.message}</p>}
            {state.status === "error" && (
              <>
                <p className="m-0 mt-3 text-white/80" role="alert">
                  {state.message}
                </p>
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-5 inline-flex min-h-11 cursor-pointer items-center rounded-lg border-0 bg-white px-4 text-sm font-semibold text-deep hover:bg-white/90"
                  >
                    {state.retryLabel ?? "Try again"}
                  </button>
                )}
              </>
            )}
          </div>
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className={`day-tile h-52 ${state.status === "loading" ? "animate-pulse" : "opacity-40"}`} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function headline(days: DailyForecast[]): string {
  const heavy = days.filter((d) => d.rainMm >= HEAVY_MM);
  if (heavy.length > 0) {
    return heavy.length === 1 ? `Heavy rain on ${weekday(heavy[0].date)}` : `Heavy rain on ${heavy.length} days`;
  }
  const rainy = days.filter((d) => d.rainMm >= DRY_MM).length;
  if (rainy === 0) return "A dry week ahead";
  return rainy === 1 ? "One rainy day this week" : `Rain on ${rainy} days this week`;
}

function Week({ data, farmName }: { data: ForecastResult; farmName: string }) {
  const { days } = data;
  const totalRain = days.reduce((sum, d) => sum + d.rainMm, 0);
  const hottest = Math.max(...days.map((d) => d.tempMaxC));
  const dryDays = days.filter((d) => d.rainMm < DRY_MM).length;

  // One shared temperature scale, so the range bars compare across days.
  const lo = Math.floor(Math.min(...days.map((d) => d.tempMinC))) - 1;
  const hi = Math.ceil(Math.max(...days.map((d) => d.tempMaxC))) + 1;
  const span = Math.max(hi - lo, 1);

  const label = days
    .map((d) => `${weekday(d.date)}: ${Math.round(d.tempMinC)} to ${Math.round(d.tempMaxC)} degrees, ${d.rainMm} millimetres of rain`)
    .join("; ");

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div className="min-w-0 max-w-xl">
          <p className="m-0 text-xs font-medium uppercase tracking-[0.14em] text-white/60">7-day outlook · {farmName}</p>
          <h2 id="forecast-heading" className="m-0 mt-2 font-display text-4xl font-bold leading-[1.05] sm:text-5xl">
            {headline(days)}
          </h2>
          <ul className="m-0 mt-3 flex list-none flex-col gap-1 p-0 text-[0.95rem] text-white/75">
            {data.summary.map((s) => (
              <li key={s}>{s.replace(/\d{4}-\d{2}-\d{2}/g, (d) => formatDay(d))}</li>
            ))}
          </ul>
        </div>
        <dl className="m-0 flex gap-6 sm:gap-8">
          <Stat label="Rain" value={`${Math.round(totalRain)}`} unit="mm" />
          <Stat label="Hottest" value={`${Math.round(hottest)}`} unit="°C" />
          <Stat label="Dry days" value={`${dryDays}`} unit="of 7" />
        </dl>
      </div>

      <ol className="m-0 grid list-none grid-cols-7 gap-1.5 p-0 sm:gap-2.5" role="img" aria-label={label}>
        {days.map((d, i) => {
          const heavy = d.rainMm >= HEAVY_MM;
          const dry = d.rainMm < DRY_MM;
          const bottom = ((d.tempMinC - lo) / span) * 100;
          const height = Math.max(((d.tempMaxC - d.tempMinC) / span) * 100, 6);
          const rainPx = dry ? 3 : Math.max((Math.min(d.rainMm, RAIN_SCALE_MM) / RAIN_SCALE_MM) * RAIN_BAR_PX, 5);
          return (
            <li key={d.date} className="day-tile flex flex-col items-center gap-2 px-1 py-3 tabular-nums sm:px-2" data-heavy={heavy}>
              <div className="text-center leading-tight">
                <p className="m-0 text-xs font-semibold sm:text-sm">{i === 0 ? "Today" : weekday(d.date)}</p>
                <p className="m-0 text-[0.65rem] text-white/55 sm:text-xs">{new Date(`${d.date}T00:00:00Z`).getUTCDate()}</p>
              </div>

              <p className="m-0 text-sm font-semibold sm:text-base">{Math.round(d.tempMaxC)}°</p>
              <div className="temp-track h-24 sm:h-28" aria-hidden="true">
                <div className="temp-fill" style={{ bottom: `${bottom}%`, height: `${height}%` }} />
              </div>
              <p className="m-0 text-xs text-white/60 sm:text-sm">{Math.round(d.tempMinC)}°</p>

              <div className="mt-1 flex w-full flex-col items-center gap-1.5 border-t border-white/10 pt-2.5">
                <div className="flex items-end" style={{ height: RAIN_BAR_PX }} aria-hidden="true">
                  <div
                    className="rain-bar w-3 rounded-t-sm sm:w-4"
                    style={{
                      height: rainPx,
                      background: heavy ? "var(--heat-lit)" : "var(--rain-lit)",
                      opacity: dry ? 0.35 : 1,
                    }}
                  />
                </div>
                <p className="m-0 text-[0.7rem] font-medium leading-none sm:text-xs">{dry ? "Dry" : `${Math.round(d.rainMm)} mm`}</p>
                <p className="m-0 text-[0.65rem] leading-none text-white/50 sm:text-[0.7rem]">{Math.round(d.rainProbabilityPct)}%</p>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="m-0 text-xs text-white/55">
        Bars show each day&apos;s low to high temperature. The small bar under it is rain, with the chance of rain below. Orange marks heavy rain ({HEAVY_MM} mm
        or more).
      </p>
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium uppercase tracking-[0.12em] text-white/55">{label}</dt>
      <dd className="m-0 flex items-baseline gap-1 tabular-nums">
        <span className="font-display text-3xl font-bold leading-none sm:text-4xl">{value}</span>
        <span className="text-sm text-white/60">{unit}</span>
      </dd>
    </div>
  );
}
