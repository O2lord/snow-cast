import { H, STATES, W } from "./NigeriaZonesMap";

// A faint map of the place the visitor is in, used as the backdrop of the full-week forecast popup. It reuses the
// state outlines from NigeriaZonesMap and zooms to fit the state they are in (for Abuja, the Federal Capital
// Territory), with the neighbouring states barely visible around it and a small dot where they are.
//
// Projection (measured from the four marked cities, which all land within a pixel): 50 map units per degree of
// latitude with 10 degrees north at y = 201, and 49.42 units per degree of longitude. Someone outside Nigeria
// gets the whole country with no dot, rather than an empty map.

export function projectToMap(lat: number, lon: number): { x: number; y: number } {
  return { x: 49.42 * lon - 122.5, y: 201 + (10 - lat) * 50 };
}

type Point = [number, number];

// The outline paths only use M, L and Z, and a state can have several separate pieces (islands).
function pieces(d: string): Point[][] {
  return d
    .split("M")
    .filter(Boolean)
    .map((piece) => {
      const n = piece.replace(/[LZ]/g, " ").trim().split(/\s+/).map(Number);
      const pts: Point[] = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
      return pts;
    });
}

// Whether a point sits inside a state's outline (even-odd across its pieces).
function contains(d: string, px: number, py: number): boolean {
  let inside = false;
  for (const pts of pieces(d)) {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function bounds(d: string): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const pts of pieces(d)) {
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { x0, y0, x1, y1 };
}

const ASPECT = 1.5; // about the shape of the popup

export function PlaceMapBackdrop({ lat, lon }: { lat: number; lon: number }) {
  const p = projectToMap(lat, lon);
  const onMap = p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H;
  const here = onMap ? STATES.find(([, d]) => contains(d, p.x, p.y)) : undefined;

  let viewBox = `0 0 ${W} ${H}`;
  if (here) {
    // Fit the state with some air around it, centred, in a box shaped like the popup.
    const b = bounds(here[1]);
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    const vh = Math.max(h / 0.62, w / 0.62 / ASPECT);
    const vw = vh * ASPECT;
    viewBox = `${(b.x0 + b.x1) / 2 - vw / 2} ${(b.y0 + b.y1) / 2 - vh / 2} ${vw} ${vh}`;
  } else if (onMap) {
    viewBox = `${p.x - 150} ${p.y - 100} 300 200`;
  }

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="pointer-events-none absolute inset-0 -z-10 h-full w-full"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      // The map melts into the background: solid in the middle, gone by the edges.
      style={{
        maskImage: "radial-gradient(ellipse at center, #000 15%, transparent 72%)",
        WebkitMaskImage: "radial-gradient(ellipse at center, #000 15%, transparent 72%)",
      }}
    >
      <g strokeLinejoin="round" strokeWidth={1}>
        {STATES.map(([name, d]) => {
          const mine = name === here?.[0];
          return (
            <path
              key={name}
              d={d}
              vectorEffect="non-scaling-stroke"
              fill={mine ? "rgb(255 255 255 / 0.035)" : "none"}
              stroke={mine ? "rgb(169 184 255 / 0.1)" : "rgb(169 184 255 / 0.035)"}
            />
          );
        })}
      </g>
      {onMap && <circle cx={p.x} cy={p.y} r={0.7} fill="var(--rain-lit)" opacity={0.45} />}
    </svg>
  );
}
