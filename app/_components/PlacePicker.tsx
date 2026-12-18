"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { callTool } from "./api";
import { CheckIcon, SearchIcon } from "./icons";
import { field, hint, input } from "./ui";

// What the person has chosen. Picking a candidate from the list is the confirm step ("Kuje, FCT. Right?"),
// so a farm is never saved on a guess.
export type PlaceChoice =
  | { mode: "none" }
  | { mode: "place"; placeId: string; name: string; label: string; zoneLabel: string }
  | { mode: "coords" };

type Candidate = {
  place_id: string;
  name: string;
  label: string;
  kind: "state" | "lga" | "ward" | "town" | "online";
  lga: string | null;
  zoneLabel: string;
};

type Found = { status: "exact" | "confirm" | "none"; candidates: Candidate[]; message: string };

const MIN_CHARS = 2;
const DEBOUNCE_MS = 350;

const KIND_LABEL: Record<Candidate["kind"], string> = {
  state: "State",
  lga: "Local government area",
  ward: "Ward",
  town: "Town",
  online: "Village or town",
};

function describe(c: Candidate): string {
  const parts = [KIND_LABEL[c.kind]];
  if (c.lga && c.kind !== "lga") parts.push(`${c.lga} LGA`);
  parts.push(c.zoneLabel);
  return parts.join(" · ");
}

// The place picker both farm forms share: search a place by name, or give latitude and longitude.
export function PlacePicker({
  value,
  onChange,
  lat,
  lon,
  onLat,
  onLon,
  keepLabel,
}: {
  value: PlaceChoice;
  onChange: (v: PlaceChoice) => void;
  lat: string;
  lon: string;
  onLat: (v: string) => void;
  onLon: (v: string) => void;
  keepLabel?: string; // shown while nothing is chosen, in the edit form ("Keep it where it is")
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  // The answer for one typed query. Kept with its query so a stale answer is never shown for newer text.
  const [result, setResult] = useState<{ query: string; found: Found | null; problem: string | null } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null); // Escape closes the list for this text
  const [active, setActive] = useState(0);
  const latest = useRef(0); // only the newest search may update the list

  const typing = value.mode === "none";
  const trimmed = query.trim();
  const current = result && result.query === trimmed ? result : null;
  const searching = typing && trimmed.length >= MIN_CHARS && current === null;
  const found = current && dismissed !== trimmed ? current.found : null;
  const problem = current?.problem ?? null;

  useEffect(() => {
    if (!typing || trimmed.length < MIN_CHARS) return;
    const mine = ++latest.current;
    const timer = setTimeout(() => {
      void callTool<Found>("resolve_location", { query: trimmed }).then((res) => {
        if (mine !== latest.current) return;
        if (!res.ok) {
          setResult({ query: trimmed, found: null, problem: res.message });
          return;
        }
        setResult({ query: trimmed, found: res.data, problem: null });
        setActive(0);
      });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      latest.current += 1; // an answer still on its way is out of date now
    };
  }, [trimmed, typing]);

  function pick(c: Candidate): void {
    onChange({ mode: "place", placeId: c.place_id, name: c.name, label: c.label, zoneLabel: c.zoneLabel });
    setQuery("");
    setResult(null);
  }

  function onKeyDown(e: KeyboardEvent): void {
    const list = found?.candidates ?? [];
    if (e.key === "ArrowDown" && list.length > 0) {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, list.length - 1));
    } else if (e.key === "ArrowUp" && list.length > 0) {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault(); // never submit the form from the search box
      const c = list[active];
      if (c) pick(c);
    } else if (e.key === "Escape" && found) {
      e.preventDefault();
      e.stopPropagation(); // close the list, not a popup around it
      setDismissed(trimmed);
    }
  }

  if (value.mode === "place") {
    return (
      <div className={field}>
        <span>Where is it?</span>
        <div className={`${input} flex items-center justify-between gap-3`}>
          <span className="min-w-0">
            <span className="block truncate font-medium">{value.label}</span>
            <span className="block truncate text-xs text-muted">{value.zoneLabel}</span>
          </span>
          <button type="button" className="shrink-0 text-sm font-semibold text-rain underline-offset-2 hover:underline" onClick={() => onChange({ mode: "none" })}>
            Change
          </button>
        </div>
      </div>
    );
  }

  if (value.mode === "coords") {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <label className={field}>
            Latitude
            <input className={input} inputMode="decimal" value={lat} onChange={(e) => onLat(e.target.value)} placeholder="e.g. 12.0022" />
          </label>
          <label className={field}>
            Longitude
            <input className={input} inputMode="decimal" value={lon} onChange={(e) => onLon(e.target.value)} placeholder="e.g. 8.592" />
          </label>
          <span className={`${hint} col-span-2`}>Sowcast covers Nigeria only.</span>
        </div>
        <button type="button" className="self-start text-sm font-semibold text-rain underline-offset-2 hover:underline" onClick={() => onChange({ mode: "none" })}>
          Search for a place by name instead
        </button>
      </div>
    );
  }

  const list = found?.candidates ?? [];
  const showEmpty = found !== null && list.length === 0 && !searching;
  return (
    <div className="flex flex-col gap-2">
      <label className={field}>
        Where is it?
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
            <SearchIcon size={16} />
          </span>
          <input
            className={`${input} w-full pl-9`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={keepLabel ? `${keepLabel}, or type a new place` : "Type a town, LGA or village"}
            maxLength={100}
            autoComplete="off"
            role="combobox"
            aria-expanded={list.length > 0}
            aria-controls={list.length > 0 ? listId : undefined}
            aria-activedescendant={list.length > 0 ? `${listId}-${active}` : undefined}
          />
        </div>
      </label>

      {list.length > 0 && (
        <ul id={listId} role="listbox" className="m-0 max-h-64 list-none overflow-y-auto rounded-xl border border-line bg-surface p-1.5">
          {found?.status === "confirm" && <li className="px-3 py-1.5 text-xs text-muted">Not sure which one you mean. Pick the right place.</li>}
          {found?.status === "exact" && <li className="px-3 py-1.5 text-xs text-muted">Is this the place?</li>}
          {list.map((c, i) => (
            <li
              key={c.place_id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(c)}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[0.95rem] ${i === active ? "bg-rain-soft" : ""}`}
            >
              <span className="min-w-0">
                <span className="block truncate">{c.label}</span>
                <span className="block truncate text-xs text-muted">{describe(c)}</span>
              </span>
              {i === active && (
                <span className="shrink-0 text-rain">
                  <CheckIcon size={16} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className={hint} aria-live="polite">
        {problem ??
          (searching
            ? "Searching…"
            : showEmpty
              ? "Nothing close in Nigeria. Check the spelling, add the state (like “Kuje, FCT”), or use latitude and longitude."
              : trimmed.length < MIN_CHARS
                ? "Add the state to narrow it down, like “Kuje, FCT”."
                : "")}
      </p>

      <button type="button" className="self-start text-sm font-semibold text-rain underline-offset-2 hover:underline" onClick={() => onChange({ mode: "coords" })}>
        Use latitude and longitude instead
      </button>
    </div>
  );
}

// Turns the picker into tool input. Returns an error sentence when the picker is not filled in properly.
export function placeInput(
  value: PlaceChoice,
  lat: string,
  lon: string,
): { input: Record<string, unknown> } | { input: null } | { error: string } {
  if (value.mode === "none") return { input: null };
  if (value.mode === "place") return { input: { place_id: value.placeId } };
  const la = Number(lat.trim());
  const lo = Number(lon.trim());
  if (lat.trim() === "" || lon.trim() === "" || !Number.isFinite(la) || !Number.isFinite(lo)) {
    return { error: "Type both latitude and longitude as numbers, or search for a place." };
  }
  return { input: { lat: la, lon: lo } };
}
