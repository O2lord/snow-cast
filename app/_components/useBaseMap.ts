"use client";

// A Google-style basemap (satellite with roads and town names, or a street map) that our own layers draw on.
// Leaflet needs the browser, so it is loaded after the page is.
import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import { STATES } from "./NigeriaZonesMap";

export type Leaflet = typeof import("leaflet");
export type BaseMap = { L: Leaflet; map: import("leaflet").Map };

// Esri's tiles are fine for testing. Check their terms (an API key) before the public launch.
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const OUTSIDE = "#eef0f4";

// The home page's hand-drawn states. Their paths use only M, L and Z, so each point goes back to latitude and
// longitude by reversing that drawing's projection.
const drawn = (d: string) =>
  d
    .split("M")
    .filter(Boolean)
    .map((ring) => {
      const n = ring.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      return Array.from({ length: Math.floor(n.length / 2) }, (_, i): [number, number] => [12 - (n[2 * i + 1] - 101) / 50, 3.38 + (n[2 * i] - 44.5) / 49.5]);
    });

type Border = { features: { geometry: { type: string; coordinates: unknown } }[] };

// Hide everything outside Nigeria and keep the map from being dragged away from it.
async function maskOutside(L: Leaflet, map: import("leaflet").Map, live: () => boolean) {
  const res = await fetch("/data/nga-border.geojson");
  if (!res.ok) return;
  const geo = (await res.json()) as Border;
  if (!live()) return;
  const holes = geo.features
    .flatMap(({ geometry: g }) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as [number, number][][][])
    .map((polygon) => polygon[0].map(([lon, lat]): [number, number] => [lat, lon]));
  const world: [number, number][] = [
    [-85, -180],
    [-85, 180],
    [85, 180],
    [85, -180],
  ];
  L.polygon([world, ...holes], {
    pane: "mask",
    renderer: L.svg({ pane: "mask", padding: 2 }),
    interactive: false,
    color: "#8a92a8",
    weight: 1.5,
    fillColor: OUTSIDE,
    fillOpacity: 1,
  }).addTo(map);
}

export function useBaseMap() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [base, setBase] = useState<BaseMap | null>(null);

  useEffect(() => {
    if (!el) return;
    let live = true;
    let map: import("leaflet").Map | undefined;
    import("leaflet").then((mod) => {
      if (!live) return;
      const L: Leaflet = (mod as unknown as { default?: Leaflet }).default ?? mod;
      map = L.map(el, { preferCanvas: true, zoomSnap: 0.5, maxZoom: 18, maxBoundsViscosity: 1 });
      const nigeria = L.latLngBounds([4.2, 2.7], [13.9, 14.7]);
      map.fitBounds(nigeria);
      map.setMinZoom(map.getBoundsZoom(nigeria));
      map.setMaxBounds(nigeria.pad(0.1));
      el.style.background = OUTSIDE;
      // Above the tiles and below our own layers.
      map.createPane("outline").style.zIndex = "250";
      const mask = map.createPane("mask");
      mask.style.zIndex = "350";
      mask.style.pointerEvents = "none";
      const drawing = L.svg({ pane: "outline", padding: 2 });
      const outline = L.layerGroup(
        STATES.map(([, d]) =>
          L.polygon(drawn(d), { pane: "outline", renderer: drawing, interactive: false, color: "#8a92a8", weight: 1, fillColor: "#ffffff", fillOpacity: 1 }),
        ),
      );
      const current = map;
      maskOutside(L, current, () => live).catch(() => {}); // without the border file the map still works
      const esri = (service: string, attribution?: string) => L.tileLayer(`${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`, { attribution, maxZoom: 18 });
      const satellite = L.layerGroup([
        esri("World_Imagery", "Powered by Esri. Imagery: Esri, Maxar, Earthstar Geographics"),
        esri("Reference/World_Transportation"),
        esri("Reference/World_Boundaries_and_Places"),
      ]).addTo(map);
      const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 18 });
      L.control.layers({ Satellite: satellite, "Street map": streets, "Outline map": outline }).addTo(map);
      L.control.scale({ imperial: false }).addTo(map);
      setBase({ L, map });
    });
    return () => {
      live = false;
      setBase(null);
      map?.remove();
    };
  }, [el]);

  return { ref: setEl, base };
}
