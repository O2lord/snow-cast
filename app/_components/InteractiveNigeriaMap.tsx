"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { StateInfo } from "../api/state-info/route";
import { BANDS, CITIES, H, STATES, W, Y10, Y75 } from "./NigeriaZonesMap";

// The zones map on the home page. Hover a state (or tap it on a phone) and it lights up, and a small card shows its
// name, today's weather and the crops that can be sown now. There is no hint text: people find it by moving over the
// map. The card opens just to the right of the map, clear of it, and only when the screen has room there; if not, it
// sits over the empty south-east corner of the map instead. The info comes from /api/state-info, fetched once when
// the page opens. The outlines and zone data live in NigeriaZonesMap.tsx.

const DISPLAY_NAME: Record<string, string> = { FCT: "Federal Capital Territory (Abuja)" };

const CARD_W = 160; // px, the card's width (w-40)
const GAP = 8; // px between the map and the card
const HALF_H = 100; // about half the card's height, so it stays inside the map's height

type Hover = { name: string; outside: boolean; y: number };

function rainText(rainMm: number, pct: number): string {
  if (rainMm < 1) return "Dry";
  return `${Math.round(rainMm)} mm rain (${Math.round(pct)}% chance)`;
}

// One line for screen readers, the same facts as the card.
function describe(name: string, info: StateInfo | undefined): string {
  if (!info) return name;
  const parts = [name];
  if (info.zone) parts.push(info.zone);
  if (info.weather) {
    parts.push(`today, near the middle of the state: ${Math.round(info.weather.tempMaxC)} degrees high, ${Math.round(info.weather.tempMinC)} low, ${rainText(info.weather.rainMm, info.weather.rainProbabilityPct)}`);
  }
  parts.push(info.plant.length ? `can sow now, from draft calendars: ${info.plant.map((c) => c.name).join(", ")}` : "no sowing window open now");
  return parts.join(". ");
}

export function InteractiveNigeriaMap() {
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [info, setInfo] = useState<Record<string, StateInfo> | null>(null);

  // The weather and crops for every state, in one request. If it fails the map still lights up the state.
  useEffect(() => {
    let live = true;
    fetch("/api/state-info")
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { states?: Record<string, StateInfo> } | null) => {
        if (live && body?.states) setInfo(body.states);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // Works out where the card goes: to the right of the map when the window has room there, else inside the map.
  function show(e: PointerEvent, name: string): void {
    const box = wrap.current?.getBoundingClientRect();
    if (!box) return;
    const outside = box.right + GAP + CARD_W <= window.innerWidth - 12;
    const y = Math.min(Math.max(e.clientY - box.top, HALF_H), Math.max(box.height - HALF_H, HALF_H));
    setHover((prev) => (prev && prev.name === name && prev.outside === outside && Math.abs(prev.y - y) < 4 ? prev : { name, outside, y }));
  }

  const lit = hover ? STATES.find(([name]) => name === hover.name) : undefined;
  const title = hover ? (DISPLAY_NAME[hover.name] ?? hover.name) : "";
  const card = hover ? info?.[hover.name] : undefined;

  return (
    <figure className="m-0 flex flex-col gap-3">
      <div ref={wrap} className="relative w-full max-w-[34rem]">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Map of Nigeria split into three agro-ecological zones: northern savanna above 10 degrees north, Middle Belt between 7.5 and 10 degrees north, and southern forest and coast below 7.5 degrees north."
          className="h-auto w-full"
          onPointerDown={(e) => {
            // Tapping the empty background clears the card that a tap left behind.
            if (e.target === e.currentTarget) setHover(null);
          }}
        >
          <defs>
            <clipPath id="ng-outline">
              {STATES.map(([name, d]) => (
                <path key={name} d={d} />
              ))}
            </clipPath>
          </defs>
          <g clipPath="url(#ng-outline)">
            {BANDS.map((b) => (
              <rect key={b.label} x={0} y={b.y} width={W} height={b.h} style={{ fill: b.fill }} />
            ))}
          </g>
          {/* A transparent fill, so the whole state (not just its outline) responds to the pointer. */}
          <g fill="transparent" stroke="var(--surface)" strokeWidth={0.9} strokeLinejoin="round">
            {STATES.map(([name, d]) => (
              <path
                key={name}
                d={d}
                onPointerEnter={(e) => show(e, name)}
                onPointerMove={(e) => show(e, name)}
                onPointerDown={(e) => show(e, name)}
                onPointerLeave={(e) => {
                  // A finger stays "on" the state after lifting, so only a mouse leaving clears it.
                  if (e.pointerType === "mouse") setHover(null);
                }}
              />
            ))}
          </g>
          {lit && (
            <path
              d={lit[1]}
              strokeLinejoin="round"
              style={{ pointerEvents: "none", fill: "color-mix(in srgb, var(--rain) 28%, transparent)", stroke: "var(--rain)", strokeWidth: 1.6 }}
            />
          )}
          <g stroke="var(--ink)" strokeWidth={1} strokeDasharray="4 4" opacity={0.45} style={{ pointerEvents: "none" }}>
            <line x1={0} x2={W} y1={Y10} y2={Y10} />
            <line x1={0} x2={W} y1={Y75} y2={Y75} />
          </g>
          <g fontSize={11} fill="var(--ink)" style={{ fontFamily: "var(--font-body), system-ui, sans-serif", pointerEvents: "none" }}>
            {CITIES.map((c) => (
              <g key={c.name}>
                <circle cx={c.x} cy={c.y} r={3.5} fill="var(--rain)" stroke="var(--surface)" strokeWidth={1.5} />
                <text x={c.x + 7} y={c.y + 4} stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
                  {c.name}
                </text>
              </g>
            ))}
          </g>
        </svg>

        {hover && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-10 flex w-40 flex-col gap-2 rounded-lg bg-deep p-3 text-left text-xs text-white shadow-lg"
            style={
              hover.outside
                ? { left: `calc(100% + ${GAP}px)`, top: hover.y, transform: "translateY(-50%)" }
                : { right: 4, bottom: 4 }
            }
          >
            <div>
              <p className="m-0 text-sm font-semibold leading-tight">{title}</p>
              {card?.zone && <p className="m-0 mt-0.5 text-white/65">{card.zone}</p>}
            </div>
            {card?.weather && (
              <div>
                <p className="m-0 text-white/55">Today, near the middle of the state</p>
                <p className="m-0 tabular-nums">
                  {Math.round(card.weather.tempMaxC)}° / {Math.round(card.weather.tempMinC)}°C
                </p>
                <p className="m-0 text-white/80">{rainText(card.weather.rainMm, card.weather.rainProbabilityPct)}</p>
              </div>
            )}
            {card && (
              <div>
                <p className="m-0 text-white/55">Sow now (draft calendars)</p>
                {card.plant.length === 0 ? (
                  <p className="m-0 text-white/80">Nothing in season</p>
                ) : (
                  <ul className="m-0 list-none p-0">
                    {card.plant.map((c) => (
                      <li key={c.name}>
                        {c.name}
                        {c.irrigated && <span className="text-white/65"> (irrigated)</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {hover ? describe(title, card) : ""}
        </p>
      </div>

      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-sm">
        {BANDS.map((b) => (
          <li key={b.label} className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block size-3.5 rounded-sm border border-line" style={{ background: b.fill }} />
            {b.label}
          </li>
        ))}
      </ul>
    </figure>
  );
}
