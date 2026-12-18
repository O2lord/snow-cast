"use client";

import { useEffect, useState } from "react";
import type { Stats } from "@/lib/stats";

/** Aggregate counts from /api/stats. Shows nothing if they cannot be read, and leaves out anything that is still zero. */
export function ImpactStats({ className = "" }: { className?: string }) {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/stats")
      .then((r) => (r.ok ? (r.json() as Promise<Stats>) : null))
      .then((s) => {
        if (live) setStats(s);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!stats) return null;
  const items = [
    { n: stats.farms, label: "farms registered" },
    { n: stats.plantings, label: "crops recorded" },
    { n: stats.alertsSent, label: "warnings sent" },
    { n: stats.lgasCovered, label: `of ${stats.lgasTotal} LGAs with a forecast reading` },
  ].filter((i) => i.n > 0);
  if (items.length === 0) return null;

  return (
    <dl className={`m-0 grid grid-cols-2 gap-3 md:grid-cols-4 ${className}`}>
      {items.map((i) => (
        <div key={i.label} className="panel flex flex-col-reverse p-4">
          <dt className="text-sm text-muted">{i.label}</dt>
          <dd className="m-0 font-display text-3xl font-bold">{i.n.toLocaleString("en-NG")}</dd>
        </div>
      ))}
    </dl>
  );
}
