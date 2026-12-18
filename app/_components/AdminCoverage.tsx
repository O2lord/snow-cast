"use client";

// Admin only: the farmer map beside its table. Choosing a row moves the map to that LGA.
import { useState } from "react";
import type { LgaCount } from "@/lib/density";
import { shortState } from "@/lib/state-name";
import { FarmerMap } from "./FarmerMap";

const PER_PAGE = 15;

export function AdminCoverage({ counts, points }: { counts: LgaCount[]; points: { lat: number; lon: number }[] }) {
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<{ id: string; lat: number; lon: number } | null>(null);
  const pages = Math.ceil(counts.length / PER_PAGE);
  const current = Math.min(page, pages - 1);
  const rows = counts.slice(current * PER_PAGE, (current + 1) * PER_PAGE);

  return (
    <div className="grid gap-5 lg:grid-cols-[3fr_2fr] lg:items-start">
      <div className="panel p-4">
        <FarmerMap counts={counts} points={points} focus={picked} />
      </div>
      <div className="panel flex flex-col gap-3 overflow-x-auto p-4">
        <table className="w-full text-left text-sm tabular-nums">
          <thead>
            <tr className="border-b border-line">
              <th className="py-2">LGA</th>
              <th>State</th>
              <th>Farmers</th>
              <th>Farms</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr
                key={c.lga.id}
                className={`cursor-pointer border-b border-line ${picked?.id === c.lga.id ? "font-semibold" : ""}`}
                style={picked?.id === c.lga.id ? { background: "#e3e7fa", color: "#1b2040" } : undefined}
                // A new object each time, so choosing the same row again brings the map back to it.
                onClick={() => setPicked({ id: c.lga.id, lat: c.lga.lat, lon: c.lga.lon })}
              >
                <td className="py-2">
                  <button type="button" className="cursor-pointer text-left underline" aria-pressed={picked?.id === c.lga.id}>
                    {c.lga.name}
                  </button>
                </td>
                <td>{shortState(c.lga.state ?? "")}</td>
                <td>{c.people}</td>
                <td>{c.farms}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {pages > 1 && (
          <nav className="flex items-center justify-between gap-2" aria-label="Table pages">
            <button type="button" className="btn" disabled={current === 0} onClick={() => setPage(current - 1)}>
              Previous
            </button>
            <span className="text-sm text-muted" aria-live="polite">
              Page {current + 1} of {pages}
            </span>
            <button type="button" className="btn" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
              Next
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
