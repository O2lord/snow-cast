"use client";

import { useEffect, useState } from "react";
import { shortState } from "@/lib/state-name";
import type { ForecastResult, SeasonCrop, SeasonResult } from "./types";

type Details = { name: string; state: string | null; forecast: ForecastResult; season: SeasonResult };

/** Forecast, crops in season and farmer band for one LGA. Give it key={id}, so each LGA starts fresh. */
export function LgaDetails({ id, farmers }: { id: string; farmers: string }) {
  const [details, setDetails] = useState<Details | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/lga?id=${encodeURIComponent(id)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const body = (await r.json()) as Details;
        if (live) setDetails(body);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id]);

  if (failed) return <p className="m-0 mt-3 text-muted">Could not load the forecast for this LGA.</p>;
  if (!details) return <p className="m-0 mt-3 text-muted">Loading the forecast…</p>;

  const crops = (list: SeasonCrop[]) => [...new Set(list.map((c) => c.name))].join(", ");
  const { forecast, season } = details;

  return (
    <div className="mt-4 flex flex-col gap-3 text-sm">
      <p className="m-0 text-base font-semibold">
        {details.name}
        {details.state ? `, ${shortState(details.state)}` : ""}
      </p>
      <p className="m-0">Farmers on Sowcast: {farmers}</p>
      <div>
        <h3 className="m-0 text-sm font-semibold">Next 7 days</h3>
        <ul className="m-0 mt-1 list-none p-0 tabular-nums">
          {forecast.days.map((d) => (
            <li key={d.date} className="flex justify-between gap-3">
              <span>{d.date}</span>
              <span>
                {Math.round(d.tempMaxC)}°C, {Math.round(d.rainMm)} mm
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold">Can be sown now (draft calendar)</h3>
        <p className="m-0">Rain-fed: {crops(season.rainFed) || "none"}</p>
        <p className="m-0">With irrigation: {crops(season.needsIrrigation) || "none"}</p>
      </div>
    </div>
  );
}
