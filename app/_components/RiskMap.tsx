"use client";

import { useEffect, useMemo, useState } from "react";
import type { Band } from "@/lib/density";
import type { HazardKind, HazardLevel } from "@/lib/hazards";
import { shortState } from "@/lib/state-name";
import { LgaDetails } from "./LgaDetails";
import { useBaseMap, type Leaflet } from "./useBaseMap";

type Entry = { id: string; name: string; state: string | null } & Partial<Record<HazardKind, HazardLevel>>;
type Hazards = { forecastStarts: string | null; computedAt: string | null; lgas: Entry[] };
type Geo = { features: { properties: { id: string } }[] };
type LayerKind = HazardKind | "farmers";

const LAYERS: { kind: HazardKind; label: string }[] = [
  { kind: "heat", label: "Heat" },
  { kind: "rain", label: "Heavy rain" },
  { kind: "dryspell", label: "Dry spell" },
];
const LEVELS: { level: HazardLevel; label: string; fill: string }[] = [
  { level: "none", label: "None", fill: "#ffffff" },
  { level: "low", label: "Low", fill: "#f4d6cc" },
  { level: "moderate", label: "Moderate", fill: "#db8a70" },
  { level: "high", label: "High", fill: "#97341b" },
];
const NO_DATA = "#aab1c2";
const BANDS: { band: Band; label: string; fill: string }[] = [
  { band: "5-9", label: "5–9 farmers", fill: "#c3caec" },
  { band: "10-49", label: "10–49", fill: "#7783c7" },
  { band: "50+", label: "50 or more", fill: "#27368f" },
];
const FEW = { label: "Fewer than 5", fill: "#ffffff" };
const STALE_MS = 18 * 60 * 60_000;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return (await res.json()) as T;
}

export function RiskMap() {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [data, setData] = useState<{ hazards: Hazards; stale: boolean } | null>(null);
  const [dataFailed, setDataFailed] = useState(false);
  const [layers, setLayers] = useState<LayerKind[]>(["heat"]);
  const { ref, base } = useBaseMap();
  const [shapes, setShapes] = useState<Map<string, import("leaflet").Polygon> | null>(null);
  const [density, setDensity] = useState<Record<string, Band> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    getJson<Geo>("/data/nga-lgas.geojson")
      .then((g) => live && setGeo(g))
      .catch(() => live && setMapFailed(true));
    getJson<Hazards>("/api/hazards")
      .then((h) => {
        if (live) setData({ hazards: h, stale: h.computedAt !== null && Date.now() - Date.parse(h.computedAt) > STALE_MS });
      })
      .catch(() => {
        if (!live) return;
        setDataFailed(true);
        setData({ hazards: { forecastStarts: null, computedAt: null, lgas: [] }, stale: false });
      });
    getJson<{ lgas: Record<string, Band> }>("/api/density")
      .then((d) => live && setDensity(d.lgas))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const byId = useMemo(() => new Map((data?.hazards.lgas ?? []).map((l) => [l.id, l])), [data]);
  // Draw the LGA outlines on the basemap once both have loaded.
  useEffect(() => {
    if (!base || !geo) return;
    const { L, map } = base;
    const byLga = new Map<string, import("leaflet").Polygon>();
    const group = L.geoJSON(geo as unknown as Parameters<Leaflet["geoJSON"]>[0], {
      onEachFeature: (feature, layer) => {
        const id = (feature.properties as { id: string }).id;
        byLga.set(id, layer as import("leaflet").Polygon);
        layer.on("click", () => setSelected(id));
      },
    }).addTo(map);
    // Announced just after the effect, so React does not re-render in the middle of it.
    let live = true;
    queueMicrotask(() => live && setShapes(byLga));
    return () => {
      live = false;
      group.remove();
      setShapes(null);
    };
  }, [base, geo]);

  // Colour them for the chosen layers. "None" stays clear so the ground shows through.
  useEffect(() => {
    if (!base || !shapes) return;
    const { L, map } = base;
    const kinds = LAYERS.filter((l) => layers.includes(l.kind)).map((l) => l.kind);
    const farmersOn = layers.includes("farmers") && density !== null;
    const dots = L.layerGroup().addTo(map);
    for (const [id, shape] of shapes) {
      const band = BANDS.findIndex((b) => b.band === density?.[id]);
      let fillColor = NO_DATA;
      let fillOpacity = 0;
      if (kinds.length > 0) {
        const level = Math.max(-1, ...kinds.map((kind) => LEVELS.findIndex((l) => l.level === byId.get(id)?.[kind])));
        fillColor = LEVELS[level]?.fill ?? NO_DATA;
        fillOpacity = level === 0 ? 0 : level < 0 ? 0.35 : 0.6;
        if (farmersOn && band >= 0)
          L.circleMarker(shape.getBounds().getCenter(), { radius: 6 + band * 3, color: "#ffffff", weight: 1.5, fillColor: "#27368f", fillOpacity: 1, interactive: false }).addTo(dots);
      } else if (farmersOn && band >= 0) {
        fillColor = BANDS[band].fill;
        fillOpacity = 0.7;
      }
      const picked = selected === id;
      shape.setStyle({ fillColor, fillOpacity, color: picked ? "#ffd400" : "#a3abc2", weight: picked ? 4 : 0.7 });
      if (picked) shape.bringToFront();
    }
    return () => {
      dots.remove();
    };
  }, [base, shapes, layers, byId, density, selected]);

  const entry = selected ? byId.get(selected) : undefined;
  const q = query.trim().toLowerCase();
  const matches = q.length < 2 ? [] : (data?.hazards.lgas ?? []).filter((l) => l.name.toLowerCase().includes(q)).slice(0, 6);
  const hazards = LAYERS.filter((l) => layers.includes(l.kind));
  const showFarmers = layers.includes("farmers") && density !== null;
  // With several hazards on, an LGA takes the highest level among them.
  const worst = (e?: Entry) => Math.max(-1, ...hazards.map((h) => LEVELS.findIndex((l) => l.level === e?.[h.kind])));
  const highCount = (data?.hazards.lgas ?? []).filter((l) => worst(l) === LEVELS.length - 1).length;
  const legend = hazards.length > 0 ? [...LEVELS, { label: "No data", fill: NO_DATA }] : showFarmers ? [FEW, ...BANDS] : [];
  const toggle = (kind: LayerKind) => setLayers((on) => (on.includes(kind) ? on.filter((x) => x !== kind) : [...on, kind]));
  const farmersIn = (id: string) => (density ? (BANDS.find((b) => b.band === density[id])?.label.replace(" farmers", "") ?? FEW.label) : "not available");
  const levelLabel = (level?: HazardLevel) => LEVELS.find((l) => l.level === level)?.label ?? "No data";

  if (!data) return <p className="panel m-0 p-4 text-muted">Loading risk levels…</p>;
  const notice = dataFailed ? "Risk levels are not available right now." : data.hazards.lgas.length === 0 ? "No weather readings yet." : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[2fr_1fr] lg:items-start">
      <section className="panel flex flex-col gap-4 p-4">
        {notice && hazards.length > 0 && <p className="m-0 font-medium">{notice}</p>}
        <div className="flex flex-wrap items-start gap-2">
          <details className="relative">
            <summary className="btn flex cursor-pointer list-none items-center gap-2">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M3 6h18M6 12h12M10 18h4" />
              </svg>
              Layers ({layers.length}) ▾
            </summary>
            <fieldset className="panel absolute left-0 top-full z-10 m-0 mt-1 flex w-48 flex-col p-3">
              <legend className="sr-only">Map layers</legend>
              {[...LAYERS, ...(density ? [{ kind: "farmers" as const, label: "Farmers" }] : [])].map((l) => (
                <label key={l.kind} className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="size-5" checked={layers.includes(l.kind)} onChange={() => toggle(l.kind)} />
                  {l.label}
                </label>
              ))}
            </fieldset>
          </details>
        </div>
        {mapFailed && <p className="m-0 text-muted">The LGA outlines could not be loaded. You can still search for an LGA.</p>}
        <div ref={ref} className="isolate h-[70vh] min-h-96 w-full rounded-lg" role="region" aria-label={`Map of Nigeria by LGA. ${highCount} LGAs are high for the chosen layers.`} />
        <ul className="m-0 flex list-none flex-wrap gap-4 p-0 text-sm">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-4 rounded border border-line" style={{ background: l.fill }} />
              {l.label}
            </li>
          ))}
        </ul>
        {layers.length === 0 && <p className="m-0 text-sm text-muted">Choose a layer to colour the map.</p>}
        {hazards.length > 0 && !notice && (
          <p className="m-0 text-sm text-muted">
            {hazards.length > 1 ? `Colour shows the highest level among ${hazards.map((h) => h.label.toLowerCase()).join(", ")}. ` : ""}
            Forecast starting {data.hazards.forecastStarts ?? "on an unknown date"}. {highCount} LGAs are high.
            {data.stale ? " These readings are more than 18 hours old." : ""}
          </p>
        )}
        {showFarmers && (
          <p className="m-0 text-sm text-muted">
            {hazards.length > 0 ? "Dots mark LGAs with 5 or more farmers; a bigger dot means more. " : ""}People with a farm on Sowcast, placed in the LGA with the nearest centre. Small numbers are hidden.
          </p>
        )}
      </section>

      <aside className="panel flex flex-col gap-4 p-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          <span>Find an LGA</span>
          <input className="min-h-11 rounded-lg border border-line bg-surface px-3 text-base" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {matches.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {matches.map((m) => (
              <button
                key={m.id}
                type="button"
                className="btn"
                onClick={() => {
                  setSelected(m.id);
                  setQuery("");
                  const shape = shapes?.get(m.id);
                  if (shape) base?.map.flyToBounds(shape.getBounds(), { maxZoom: 11 });
                }}
              >
                {m.name}, {shortState(m.state ?? "")}
              </button>
            ))}
          </div>
        )}
        <div aria-live="polite">
          {entry ? (
            <>
              <h2 className="m-0 text-xl font-semibold">
                {entry.name}, {shortState(entry.state ?? "")}
              </h2>
              <dl className="m-0 mt-3 flex flex-col gap-2">
                {LAYERS.map((l) => (
                  <div key={l.kind} className="flex justify-between gap-4">
                    <dt>{l.label}</dt>
                    <dd className="m-0 font-semibold">{levelLabel(entry[l.kind])}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="m-0 text-muted">{selected ? "No hazard reading for this LGA." : "Choose an LGA on the map or search by name."}</p>
          )}
          {selected && <LgaDetails key={selected} id={selected} farmers={farmersIn(selected)} />}
        </div>
      </aside>
    </div>
  );
}
