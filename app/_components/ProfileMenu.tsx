"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronIcon } from "./icons";

// The profile corner of the app bar: an avatar button that opens a small menu.
export function ProfileMenu({ username }: { username: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const initial = (username.trim()[0] ?? "?").toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="flex min-h-11 items-center gap-2.5 rounded-full border border-line bg-surface py-1 pl-1 pr-3 hover:border-rain"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="grid size-9 place-items-center rounded-full bg-deep font-display text-base font-bold text-white" aria-hidden="true">
          {initial}
        </span>
        <span className="hidden max-w-32 truncate text-sm font-semibold sm:inline">{username}</span>
        <span className="text-muted">
          <ChevronIcon size={16} />
        </span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-line bg-surface p-2 shadow-[0_16px_40px_-12px_rgb(20_26_74/0.35)]"
        >
          <div className="border-b border-line px-3 pb-3 pt-2">
            <p className="m-0 text-xs text-muted">Signed in</p>
            <p className="m-0 truncate font-display text-lg font-bold">{username}</p>
          </div>
          <div className="pt-2">
            <Link href="/profile" role="menuitem" className="menu-item no-underline" onClick={() => setOpen(false)}>
              <span className="font-medium">Profile</span>
            </Link>
            <Link href="/connect" role="menuitem" className="menu-item no-underline" onClick={() => setOpen(false)}>
              <span className="flex flex-col">
                <span className="font-medium">Claude and ChatGPT</span>
                <span className="text-xs text-muted">Connect Sowcast to your AI</span>
              </span>
            </Link>
            <form action="/api/auth/logout?next=/dashboard" method="post">
              <button type="submit" role="menuitem" className="menu-item">
                Sign out
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
