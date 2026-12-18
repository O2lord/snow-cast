// A faint outline of Nigeria for the home page hero to sit on, like the globe behind ClimatrixAI's headline.
// It is decoration only: it carries no data, the dots mark four well-known cities and are not farmers or live
// readings, and it is hidden from screen readers. Outlines come from NigeriaZonesMap.tsx so the two maps agree.
// A server component: nothing in it is interactive. The motion is pure CSS (see .ng-sweep in globals.css): a scanner
// sweeps across the country from west to east and each state, and each city dot, pulses at the moment it passes.
//
// The parent must be `relative isolate overflow-hidden`, so this sits behind the hero content (-z-10) and is clipped.

import type { CSSProperties } from "react";
import { CITIES, H, STATES, W } from "./NigeriaZonesMap";

// Fades the map out toward the edges so it never competes with the headline.
const FADE = "radial-gradient(ellipse 70% 85% at 50% 50%, #000 35%, transparent 100%)";

// These must match the 10 second loop, the 72% sweep and the 70 unit wide scanner in globals.css.
const LOOP_S = 10;
const SWEEP_SHARE = 0.72;
const BAND = 70;

// Seconds into the loop when the scanner's leading edge reaches this x on the map.
function reach(x: number): string {
  const f = (Math.min(Math.max(x, 0), W) / (W + BAND)) * SWEEP_SHARE;
  return `${(f * LOOP_S).toFixed(2)}s`;
}

// The middle of a state from east to west (the outline paths hold x, y pairs).
function middleX(d: string): number {
  const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < nums.length; i += 2) {
    lo = Math.min(lo, nums[i]);
    hi = Math.max(hi, nums[i]);
  }
  return Number.isFinite(lo) ? (lo + hi) / 2 : W / 2;
}

export function NigeriaBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      style={{ maskImage: FADE, WebkitMaskImage: FADE }}
    >
      <div
        className="absolute inset-0"
        style={{ backgroundImage: "radial-gradient(var(--line) 1px, transparent 1.5px)", backgroundSize: "28px 28px" }}
      />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 h-full w-full">
        <defs>
          <clipPath id="ng-hero-land">
            {STATES.map(([name, d]) => (
              <path key={name} d={d} />
            ))}
          </clipPath>
          <linearGradient id="ng-hero-band" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" style={{ stopColor: "var(--rain)", stopOpacity: 0 }} />
            <stop offset="1" style={{ stopColor: "var(--rain)", stopOpacity: 0.3 }} />
          </linearGradient>
        </defs>

        <g fill="var(--rain)" fillOpacity={0.04} stroke="var(--rain)" strokeOpacity={0.16} strokeWidth={0.8} strokeLinejoin="round">
          {STATES.map(([name, d]) => (
            <path key={name} d={d} className="ng-state" style={{ animationDelay: reach(middleX(d)) }} />
          ))}
        </g>

        {/* The scanner: a soft band with a bright leading edge, shown only over the land. */}
        <g clipPath="url(#ng-hero-land)">
          <g className="ng-sweep" style={{ "--ng-w": `${W}px`, opacity: 0 } as CSSProperties}>
            <rect x={0} y={0} width={BAND} height={H} fill="url(#ng-hero-band)" />
            <rect x={BAND - 1.5} y={0} width={1.5} height={H} fill="var(--rain)" fillOpacity={0.7} />
          </g>
        </g>

        <g fill="var(--rain)">
          {CITIES.map((c) => (
            <g key={c.name}>
              <circle cx={c.x} cy={c.y} r={9} fillOpacity={0.1} />
              <circle cx={c.x} cy={c.y} r={3} fillOpacity={0.5} />
              <circle
                cx={c.x}
                cy={c.y}
                r={6}
                fill="none"
                stroke="var(--rain)"
                strokeWidth={1.2}
                className="ng-ping"
                style={{ animationDelay: reach(c.x) }}
              />
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
