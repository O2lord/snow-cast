// Class names shared by the dashboard components, matching the Connect page.

export const panel = "panel flex flex-col gap-4 p-5 sm:p-6";
export const notice = "m-0 rounded-lg border p-3 text-sm";
export const okNotice = `${notice} border-rain bg-rain-soft`;
export const errorNotice = `${notice} border-[color-mix(in_srgb,#c0392b_55%,transparent)] bg-[color-mix(in_srgb,#c0392b_12%,transparent)]`;
export const warnNotice = `${notice} border-[color-mix(in_srgb,var(--gold)_60%,transparent)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)]`;

export const field = "flex flex-col gap-1.5 text-sm font-medium";
export const input = "rounded-lg border border-line bg-paper px-3 py-2.5 text-base font-normal text-ink placeholder:text-muted";
export const hint = "text-xs font-normal text-muted";

// App shell navigation. The current page carries aria-current="page", which fills it in indigo.
export const navItem =
  "flex w-full min-h-11 cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3.5 text-left text-[0.95rem] font-medium text-muted no-underline transition-colors hover:bg-ink/5 hover:text-ink aria-[current=page]:bg-deep aria-[current=page]:text-white";
export const tabItem =
  "flex min-h-15 flex-col items-center justify-center gap-0.5 text-[0.7rem] font-semibold text-muted no-underline aria-[current=page]:text-rain";

// A clickable card (farm cards, shortcuts). Add flex-col or flex-row where it is used.
export const card = "flex gap-3.5 rounded-2xl border border-line bg-surface px-5 py-4 text-ink no-underline transition-colors hover:border-rain";

// Phone-friendly tap targets.
export const btn = "btn min-h-11";
export const btnPrimary = "btn btn-primary min-h-11";
