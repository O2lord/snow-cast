"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, ChevronIcon, SearchIcon } from "./icons";
import { field, input } from "./ui";

export type Option = { value: string; label: string; hint?: string };

// A select that looks like the rest of the form and can be searched.
// Keys: Up/Down move, Enter picks, Escape closes, Home/End jump. Search shows by default once there are more than 6 options.
export function Combobox({
  label,
  value,
  onChange,
  options,
  placeholder = "Choose",
  searchable,
  searchPlaceholder = "Search",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
}) {
  const labelId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const showSearch = searchable ?? options.length > 6;
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q === "" ? options : options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  function openList(): void {
    setQuery("");
    const at = options.findIndex((o) => o.value === value);
    setActive(Math.max(at, 0));
    setOpen(true);
  }

  function close(returnFocus: boolean): void {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  function pick(o: Option): void {
    onChange(o.value);
    close(true);
  }

  // Focus the search box (or the list, when there is no search) as soon as it opens.
  useEffect(() => {
    if (!open) return;
    (showSearch ? searchRef.current : popRef.current)?.focus();
  }, [open, showSearch]);

  // Close when the person clicks anywhere else.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Keep the highlighted option in view while arrowing through a long list.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function onKeyDown(e: KeyboardEvent): void {
    const last = filtered.length - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, Math.max(last, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(last, 0));
    } else if (e.key === "Enter") {
      e.preventDefault(); // never submit the form behind it
      const o = filtered[active];
      if (o) pick(o);
    } else if (e.key === "Escape") {
      // Close only the list, not a popup around it.
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className={field}>
      <span id={labelId}>{label}</span>
      <div ref={root} className="relative">
        <button
          ref={trigger}
          type="button"
          className={`${input} flex w-full items-center justify-between gap-3 text-left`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={labelId}
          onClick={() => (open ? close(false) : openList())}
        >
          <span className={selected ? "truncate" : "truncate text-muted"}>{selected ? selected.label : placeholder}</span>
          <span className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}>
            <ChevronIcon size={16} />
          </span>
        </button>

        {open && (
          <div
            ref={popRef}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            className="absolute inset-x-0 top-full z-50 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface font-normal shadow-[0_12px_32px_-8px_rgb(20_26_74/0.28)] outline-none"
          >
            {showSearch && (
              <div className="flex items-center gap-2 border-b border-line px-3">
                <span className="text-muted">
                  <SearchIcon size={16} />
                </span>
                <input
                  ref={searchRef}
                  className="min-h-11 w-full bg-transparent text-base text-ink outline-none placeholder:text-muted"
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
                  aria-label={`Search ${label.toLowerCase()}`}
                  autoComplete="off"
                />
              </div>
            )}
            <ul id={listId} ref={listRef} role="listbox" aria-labelledby={labelId} className="m-0 max-h-60 list-none overflow-y-auto p-1.5">
              {filtered.length === 0 && <li className="px-3 py-3 text-sm text-muted">No match for “{query.trim()}”.</li>}
              {filtered.map((o, i) => {
                const isSelected = o.value === value;
                return (
                  <li
                    key={o.value}
                    id={`${listId}-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={isSelected}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[0.95rem] ${
                      i === active ? "bg-rain-soft" : ""
                    } ${isSelected ? "font-semibold" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{o.label}</span>
                      {o.hint && <span className="block truncate text-xs font-normal text-muted">{o.hint}</span>}
                    </span>
                    {isSelected && (
                      <span className="shrink-0 text-rain">
                        <CheckIcon size={16} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
