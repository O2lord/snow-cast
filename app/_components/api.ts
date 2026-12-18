// How the dashboard talks to the server: one call per Sowcast tool, answered by app/api/farmer/[tool]/route.ts.
// Errors come back as plain sentences a farmer can act on, never as exceptions.

export type CallResult<T> = { ok: true; data: T } | { ok: false; message: string };

export async function callTool<T>(tool: string, input: Record<string, unknown> = {}): Promise<CallResult<T>> {
  try {
    const res = await fetch(`/api/farmer/${tool}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (res.status === 401) return { ok: false, message: "Your sign-in has ended. Reload the page and sign in again." };
    const body = (await res.json().catch(() => ({}))) as { result?: T; error?: unknown };
    if (!res.ok || body.result === undefined) {
      return { ok: false, message: typeof body.error === "string" ? body.error : "Something went wrong. Please try again." };
    }
    return { ok: true, data: body.result };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

// "2026-11-28" -> "28 Nov 2026". Fixed locale and UTC, so the server and the browser print the same thing.
export function formatDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function weekday(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
}
