"use client";

// Admin only: where farmers are. Zoomed out, a circle for each LGA; zoomed in, a dot for each farm.
// Do not use this on a public page: it shows where single farms are.
import { useEffect, useState } from "react";
import type { LgaCount } from "@/lib/density";
import { useBaseMap } from "./useBaseMap";

const FARMS_FROM = 10; // zoom level where single farms replace the LGA totals

export function FarmerMap({ counts, points, focus }: { counts: LgaCount[]; points: { lat: number; lon: number }[]; focus: { lat: number; lon: number } | null }) {
  const { ref, base } = useBaseMap();
  const [single, setSingle] = useState(false);

  useEffect(() => {
    if (!base || !focus) return;
    base.map.flyTo([focus.lat, focus.lon], 13);
    // On a phone the map is above the table, so bring it back into view.
    base.map.getContainer().scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [base, focus]);

  useEffect(() => {
    if (!base) return;
    const { L, map } = base;
    const style = { color: "#ffffff", weight: 1.5, fillColor: "#3b4fd1", fillOpacity: 0.9 };
    const totals = L.layerGroup(
      counts.map((c) =>
        L.circleMarker([c.lga.lat, c.lga.lon], { ...style, radius: Math.min(5 + Math.sqrt(c.people), 18) })
          .bindTooltip(`${c.lga.name}: ${c.people} ${c.people === 1 ? "farmer" : "farmers"}`)
          .on("click", () => map.flyTo([c.lga.lat, c.lga.lon], 13)),
      ),
    );
    const farms = L.layerGroup(points.map((p) => L.circleMarker([p.lat, p.lon], { ...style, radius: 6 })));
    const show = () => {
      const close = map.getZoom() >= FARMS_FROM;
      (close ? totals : farms).remove();
      (close ? farms : totals).addTo(map);
      setSingle(close);
    };
    show();
    map.on("zoomend", show);
    return () => {
      map.off("zoomend", show);
      totals.remove();
      farms.remove();
    };
  }, [base, counts, points]);

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted">{single ? "Each dot is one farm." : "Each circle is an LGA. Click one, or zoom in, to see single farms."}</p>
      <div ref={ref} className="isolate h-[70vh] min-h-96 w-full rounded-lg" role="region" aria-label="Map of farmers. The table lists the totals." />
    </div>
  );
}
