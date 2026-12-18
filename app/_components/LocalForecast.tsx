"use client";

import { useCallback, useEffect, useState } from "react";
import { weekday } from "./api";
import { ForecastHero, headline, type ForecastState } from "./ForecastCard";
import { Modal } from "./Modal";
import { PlaceMapBackdrop } from "./PlaceMapBackdrop";
import type { ForecastResult } from "./types";

// The home page forecast: the visitor's own 7-day forecast. A small card sits beside the headline; clicking it
// opens the full forecast (the same panel the dashboard uses for a farm) in a popup.
// The browser asks for the location as soon as the page opens.

const HEAVY_MM = 25; // matches THRESHOLDS.heavyRainMm in lib/weather.ts
const DRY_MM = 1; // matches THRESHOLDS.dryDayMm in lib/weather.ts
const ASKING = "Allow location to see the weather where you are.";

function locationProblem(error: GeolocationPositionError): { message: string; retryLabel: string } {
  if (error.code === error.PERMISSION_DENIED) {
    return {
      message: "Location is blocked for this site. Click the location icon in the address bar, choose Allow, then try again.",
      retryLabel: "I've allowed it, try again",
    };
  }
  if (error.code === error.TIMEOUT) return { message: "Finding your location took too long.", retryLabel: "Try again" };
  return { message: "Could not find your location. Check that location is on for this device.", retryLabel: "Try again" };
}

export function LocalForecast() {
  const [state, setState] = useState<ForecastState>({ status: "loading", message: ASKING });
  const [open, setOpen] = useState(false);
  // Where the browser says the visitor is. Kept only in this page's memory, to centre the map in the popup.
  const [here, setHere] = useState<{ lat: number; lon: number } | null>(null);

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setState({ status: "error", message: "This browser cannot share its location." });
      return;
    }
    setState({ status: "loading", message: ASKING });
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        setHere({ lat: coords.latitude, lon: coords.longitude });
        setState({ status: "loading", message: "Getting the forecast for where you are…" });
        try {
          const res = await fetch(`/api/forecast?lat=${coords.latitude}&lon=${coords.longitude}`);
          const body = (await res.json().catch(() => ({}))) as { result?: ForecastResult; error?: unknown };
          if (!res.ok || !body.result) {
            setState({ status: "error", message: typeof body.error === "string" ? body.error : "Could not get your forecast. Please try again." });
            return;
          }
          setState({ status: "ready", data: body.result });
        } catch {
          setState({ status: "error", message: "Could not reach the server. Check your connection and try again." });
        }
      },
      (error) => setState({ status: "error", ...locationProblem(error) }),
      // Town-level accuracy is enough for a forecast, and is faster and kinder to the battery.
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 30 * 60_000 },
    );
  }, []);

  // Ask on arrival. Deferred one tick, so the state updates happen after the browser answers, not during this effect.
  useEffect(() => {
    const id = window.setTimeout(locate, 0);
    return () => window.clearTimeout(id);
  }, [locate]);

  const place = state.status === "ready" ? state.data.location : "Where you are";

  return (
    <>
      {state.status === "ready" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="hero group flex w-full cursor-pointer flex-col gap-5 border-0 p-5 text-left transition-transform hover:-translate-y-0.5 sm:p-6"
        >
          <CompactWeek data={state.data} />
        </button>
      ) : (
        <div className="hero flex min-h-64 flex-col justify-between gap-5 p-5 sm:p-6" aria-busy={state.status === "loading"}>
          <div>
            <p className="m-0 text-xs font-medium uppercase tracking-[0.14em] text-white/60">7-day outlook · {place}</p>
            <p className="m-0 mt-2 font-display text-2xl font-bold leading-tight">
              {state.status === "loading" ? "Reading the sky…" : "No forecast yet"}
            </p>
            <p className="m-0 mt-2 text-sm text-white/75" role={state.status === "error" ? "alert" : undefined}>
              {state.message}
            </p>
          </div>
          {state.status === "error" ? (
            <button
              type="button"
              onClick={locate}
              className="inline-flex min-h-11 cursor-pointer items-center self-start rounded-lg border-0 bg-white px-4 text-sm font-semibold text-deep hover:bg-white/90"
            >
              {state.retryLabel ?? "Try again"}
            </button>
          ) : (
            <div className="grid grid-cols-7 gap-1.5" aria-hidden="true">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="day-tile h-24 animate-pulse" />
              ))}
            </div>
          )}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Weather where you are" wide hideTitle>
        <ForecastHero
          state={state}
          place={place}
          onRetry={locate}
          backdrop={here ? <PlaceMapBackdrop lat={here.lat} lon={here.lon} /> : undefined}
        />
      </Modal>
    </>
  );
}

// The small version: headline, three numbers and a mini row of days. The full detail is in the popup.
function CompactWeek({ data }: { data: ForecastResult }) {
  const { days } = data;
  const totalRain = days.reduce((sum, d) => sum + d.rainMm, 0);
  const hottest = Math.max(...days.map((d) => d.tempMaxC));
  const dryDays = days.filter((d) => d.rainMm < DRY_MM).length;

  return (
    <>
      <div>
        <p className="m-0 text-xs font-medium uppercase tracking-[0.14em] text-white/60">7-day outlook · {data.location}</p>
        <p className="m-0 mt-2 font-display text-2xl font-bold leading-tight sm:text-3xl">{headline(days)}</p>
      </div>

      <dl className="m-0 flex gap-6">
        {[
          { label: "Rain", value: Math.round(totalRain), unit: "mm" },
          { label: "Hottest", value: Math.round(hottest), unit: "°C" },
          { label: "Dry days", value: dryDays, unit: "of 7" },
        ].map((s) => (
          <div key={s.label} className="flex flex-col gap-0.5">
            <dt className="text-[0.65rem] font-medium uppercase tracking-[0.12em] text-white/55">{s.label}</dt>
            <dd className="m-0 flex items-baseline gap-1 tabular-nums">
              <span className="font-display text-2xl font-bold leading-none">{s.value}</span>
              <span className="text-xs text-white/60">{s.unit}</span>
            </dd>
          </div>
        ))}
      </dl>

      <ol className="m-0 grid list-none grid-cols-7 gap-1.5 p-0" aria-label="Day by day">
        {days.map((d, i) => {
          const heavy = d.rainMm >= HEAVY_MM;
          const dry = d.rainMm < DRY_MM;
          return (
            <li key={d.date} className="day-tile flex flex-col items-center gap-1 px-0.5 py-2 tabular-nums" data-heavy={heavy}>
              <span className="text-[0.7rem] font-semibold">{i === 0 ? "Today" : weekday(d.date)}</span>
              <span className="text-sm font-semibold">{Math.round(d.tempMaxC)}°</span>
              <span className="text-[0.65rem] text-white/60">{dry ? "Dry" : `${Math.round(d.rainMm)} mm`}</span>
            </li>
          );
        })}
      </ol>

      <span className="flex items-center gap-1.5 text-xs font-medium text-white/70 group-hover:text-white">
        See the full week
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 4h6v6M20 4l-8 8M10 6H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5" />
        </svg>
      </span>
    </>
  );
}
