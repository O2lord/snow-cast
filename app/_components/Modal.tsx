"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { CloseIcon } from "./icons";

// A popup built on the native <dialog>: it traps focus, closes on Escape, and sits above the page.
// The children are only mounted while it is open, so a form inside starts fresh every time.
export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
  hideTitle = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Wide popups (the full forecast) are up to 64rem across and scroll inside when taller than the screen. */
  wide?: boolean;
  /** No visible heading: the content fills the popup edge to edge and the close button floats over its top-right
   *  corner (white, so the content should be dark there). The title is still read out by screen readers. */
  hideTitle?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="modal"
      style={{
        ...(wide ? { width: "min(64rem, calc(100vw - 1.5rem))", maxHeight: "calc(100dvh - 2rem)", overflowY: "auto" } : {}),
        // Edge-to-edge content brings its own rounded corners, so the popup itself must not show behind them.
        ...(hideTitle ? { background: "transparent", border: 0, boxShadow: "none" } : {}),
      }}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        // A click on the dimmed backdrop lands on the dialog element itself.
        if (e.target === ref.current) onClose();
      }}
    >
      {open && hideTitle && (
        <div className="relative">
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
          <button
            type="button"
            className="icon-btn absolute right-3 top-3 z-10 !text-white hover:!bg-white/10 hover:!text-white"
            onClick={onClose}
            aria-label="Close"
          >
            <CloseIcon />
          </button>
          {children}
        </div>
      )}
      {open && !hideTitle && (
        <div className="flex flex-col gap-5 p-5 sm:p-7">
          <header className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="m-0 font-display text-2xl font-bold leading-tight">
              {title}
            </h2>
            <button type="button" className="icon-btn -mr-2 -mt-1 shrink-0" onClick={onClose} aria-label="Close">
              <CloseIcon />
            </button>
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}
