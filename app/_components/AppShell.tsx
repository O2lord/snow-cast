import type { CSSProperties, ReactNode } from "react";
import { AppBar } from "./AppBar";
import { BottomNav, Sidebar } from "./Sidebar";

// The frame around every signed-in page: app bar on top, navigation on the left (bottom on a phone), page on the right.
// Signed out, there is nothing to navigate to yet, so only the app bar shows.
export function AppShell({ username, isAdmin = false, children }: { username: string | null; isAdmin?: boolean; children: ReactNode }) {
  if (!username) {
    return (
      <div className="flex min-h-screen flex-col">
        <AppBar username={null} />
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pb-16 pt-10 sm:px-6">{children}</main>
      </div>
    );
  }

  // The sidebar sits on the left edge of the window; the page takes the rest, capped so lines stay readable.
  return (
    <div className="flex min-h-screen flex-col">
      <AppBar username={username} />
      <div className="flex flex-1">
        <Sidebar isAdmin={isAdmin} />
        <main className="min-w-0 flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-16 lg:pt-8">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">{children}</div>
        </main>
      </div>
      <BottomNav isAdmin={isAdmin} />
    </div>
  );
}

// Where each raindrop lands (% across), when it starts, how long its loop is, and an optional color.
// Uneven timings are on purpose: evenly spaced drops look like a machine, uneven ones look like rain.
const DROPS: { x: number; delay: number; dur: number; color?: string }[] = [
  { x: 20, delay: 0.0, dur: 1.7 },
  { x: 33, delay: 0.9, dur: 1.5 },
  { x: 45, delay: 0.3, dur: 1.9, color: "var(--gold)" },
  { x: 57, delay: 1.2, dur: 1.6 },
  { x: 69, delay: 0.6, dur: 1.8 },
  { x: 80, delay: 1.5, dur: 1.5 },
  { x: 27, delay: 1.4, dur: 2.0 },
  { x: 63, delay: 0.1, dur: 2.1 },
  { x: 39, delay: 1.8, dur: 1.7 },
];

// The loading state while a page fetches the signed-in person and their data.
export function ShellLoading() {
  return (
    <div className="flex min-h-screen flex-col">
      <AppBar username={null} />
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-16" role="status" aria-live="polite">
        <div className="rain" aria-hidden="true">
          <svg className="rain-cloud" viewBox="0 0 160 80" fill="none">
            <defs>
              <linearGradient id="cloud-fill" gradientUnits="userSpaceOnUse" x1="0" y1="8" x2="0" y2="70">
                <stop offset="0" style={{ stopColor: "var(--rain)" }} />
                <stop offset="1" style={{ stopColor: "var(--deep)" }} />
              </linearGradient>
            </defs>
            <rect x="12" y="40" width="136" height="30" rx="15" fill="url(#cloud-fill)" />
            <circle cx="52" cy="43" r="22" fill="url(#cloud-fill)" />
            <circle cx="84" cy="32" r="28" fill="url(#cloud-fill)" />
            <circle cx="118" cy="45" r="20" fill="url(#cloud-fill)" />
          </svg>
          {DROPS.map((d, i) => (
            <span
              key={i}
              className="rain-drop"
              style={{ "--x": `${d.x}%`, "--delay": `${d.delay}s`, "--dur": `${d.dur}s`, ...(d.color ? { "--c": d.color } : {}) } as CSSProperties}
            >
              <i className="rain-streak" />
              <i className="rain-ripple" />
            </span>
          ))}
        </div>
        <p className="m-0 font-display text-lg font-semibold text-ink">Reading the sky…</p>
      </main>
    </div>
  );
}

const SIGN_IN_ERRORS: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  state: "That sign-in link expired or did not start here. Please try again.",
  oauth: "Discord sign-in did not work. Please try again.",
  // Connecting Discord to an account that is already signed in (see lib/auth/accounts.ts).
  farm_clash:
    "Your email account and your Discord account each have a farm with the same name. Rename one of them (in Discord with /editfarm, or on the Farms page), then connect Discord again.",
  other_discord: "This account is already connected to a different Discord account.",
  email_taken: "That email already belongs to another Sowcast account that has its own Discord connection.",
  signed_out: "Your session ended. Please sign in again.",
};

/** The error text for a `?error=` value from the sign-in flow, if it is one we know. */
export function signInError(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? SIGN_IN_ERRORS[value] : undefined;
}
