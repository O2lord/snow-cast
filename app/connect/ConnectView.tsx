"use client";

import { useState, type FormEvent } from "react";
import type { TokenView } from "@/lib/mcp-tokens";

// The name the connector is saved under in Claude Code.
const CONNECTOR_NAME = "sowcast";

const box = "panel flex flex-col gap-4 p-5 sm:p-6";
const notice = "m-0 rounded-lg border p-3 text-sm";
const errorNotice = `${notice} border-[color-mix(in_srgb,#c0392b_55%,transparent)] bg-[color-mix(in_srgb,#c0392b_12%,transparent)]`;
const warnNotice = `${notice} border-[color-mix(in_srgb,var(--gold)_60%,transparent)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)]`;

type Fresh = { token: string; label: string };

async function api(path: string, method: "GET" | "POST" | "DELETE", body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, message: typeof data.error === "string" ? data.error : "Something went wrong. Please try again." };
    return { ok: true, data };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function ConnectView({
  initial,
  loadError,
  maxTokens,
  serverUrl,
}: {
  initial: TokenView[] | null;
  loadError: string | null;
  maxTokens: number;
  serverUrl: string | null;
}) {
  const [tokens, setTokens] = useState<TokenView[]>(initial ?? []);
  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Fresh | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const atLimit = tokens.length >= maxTokens;
  const address = serverUrl ?? "<the connector address>";

  async function reload(): Promise<void> {
    const res = await api("/api/tokens", "GET");
    if (!res.ok) return setMessage(res.message);
    if (Array.isArray(res.data.tokens)) setTokens(res.data.tokens as TokenView[]);
  }

  async function onCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setMessage(null);
    const res = await api("/api/tokens", "POST", { label });
    setCreating(false);
    if (!res.ok) return setMessage(res.message);
    if (typeof res.data.token !== "string") {
      setMessage("The token came back in a shape this page does not understand. Revoke any new token below and try again.");
      return void (await reload());
    }
    setFresh({ token: res.data.token, label: label.trim() });
    setLabel("");
    await reload();
  }

  async function onRevoke(t: TokenView): Promise<void> {
    if (pendingId) return;
    const name = t.label === "" ? "this token" : `"${t.label}"`;
    if (!window.confirm(`Revoke ${name}? It stops working on its next request, and anything connected with it needs a new token.`)) return;
    setPendingId(t.id);
    setMessage(null);
    const res = await api(`/api/tokens/${t.id}`, "DELETE");
    setPendingId(null);
    if (!res.ok) return setMessage(res.message);
    await reload();
  }

  return (
    <div className="flex flex-col gap-6">
      {loadError && (
        <p className={errorNotice} role="alert">
          {loadError}
        </p>
      )}
      {message && (
        <p className={notice + " border-line"} aria-live="polite">
          {message}
        </p>
      )}
      {serverUrl === null && (
        <p className={warnNotice}>MCP_PUBLIC_URL is not set on this server, so the links below show a placeholder. See env.example.</p>
      )}

      {fresh && (
        <section className={box + " border-rain"} aria-live="polite">
          <h2 className="m-0 text-xl font-semibold">Your new token{fresh.label === "" ? "" : `: ${fresh.label}`}</h2>
          <p className={warnNotice}>
            Copy it now. It is shown only once. If you lose it, revoke it and make another. The link contains the token, so treat it like a
            password: anyone who has it can use Sowcast as you until you revoke it.
          </p>
          <CopyBlock title="Connector link (Claude on web, desktop and phone; ChatGPT)" text={`${address}/${fresh.token}`} />
          <CopyBlock
            title="Claude Code command"
            text={`claude mcp add --transport http ${CONNECTOR_NAME} ${address} --header "Authorization: Bearer ${fresh.token}"`}
          />
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Other forms: the token alone, or as a header value</summary>
            <div className="mt-3 flex flex-col gap-4">
              <CopyBlock title="Token" text={fresh.token} />
              <CopyBlock title="Header value" text={`Bearer ${fresh.token}`} />
            </div>
          </details>
          <div className="flex justify-end">
            <button type="button" className="btn" onClick={() => setFresh(null)}>
              I have saved it
            </button>
          </div>
        </section>
      )}

      <form onSubmit={(e) => void onCreate(e)} className={box}>
        <h2 className="m-0 text-xl font-semibold">New token</h2>
        {atLimit && <p className={warnNotice}>You have {maxTokens} active tokens, the most one account may hold. Revoke one to make another.</p>}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Label (optional)
          <input
            type="text"
            maxLength={60}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="for example: phone, laptop"
            className="rounded-lg border border-line bg-paper px-3 py-2.5 text-base font-normal text-ink placeholder:text-muted"
          />
          <span className="text-xs font-normal text-muted">Only to tell your tokens apart in the list below.</span>
        </label>
        <div className="flex justify-end">
          <button type="submit" disabled={creating || atLimit} className="btn btn-primary">
            {creating ? "Creating…" : "Create token"}
          </button>
        </div>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="m-0 text-xl font-semibold">
          Your tokens ({tokens.length} of {maxTokens})
        </h2>
        {tokens.length === 0 ? (
          <p className="panel m-0 p-5 text-sm text-muted">No active tokens yet. Create one above to connect Claude or ChatGPT.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {tokens.map((t) => (
              <li key={t.id} className="panel flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  {/* The label is typed by the person: React renders it as plain text. */}
                  <p className="m-0 break-words text-sm font-semibold">{t.label === "" ? "Unlabeled token" : t.label}</p>
                  <p className="m-0 text-xs text-muted">
                    Created {formatDate(t.createdAt)}. {t.lastUsedAt ? `Last used ${formatDate(t.lastUsedAt)}.` : "Never used."}
                  </p>
                </div>
                <button type="button" disabled={pendingId === t.id} onClick={() => void onRevoke(t)} className="btn">
                  {pendingId === t.id ? "Revoking…" : "Revoke"}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 text-xs text-muted">A token never expires on its own: revoke it when you stop using it or if you think it leaked.</p>
      </section>

      <section className={box}>
        <h2 className="m-0 text-xl font-semibold">How to connect</h2>
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-base font-semibold">Claude (web, desktop or phone)</h3>
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted">
            <li>Open Settings, then Connectors, then Add custom connector.</li>
            <li>Paste the connector link shown with your new token as the address. Leave any sign-in fields empty.</li>
            <li>Add the connector, then turn it on in a conversation.</li>
          </ol>
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-base font-semibold">Claude Code</h3>
          <p className="m-0 text-sm text-muted">
            Run the command shown with your new token. It saves the connector as <span className="cmd">{CONNECTOR_NAME}</span>.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-base font-semibold">ChatGPT</h3>
          <p className="m-0 text-sm text-muted">
            Where your plan allows custom connectors, add one with the connector link as the address and no authentication.
          </p>
        </div>
      </section>
    </div>
  );
}

function CopyBlock({ title, text }: { title: string; text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{title}</span>
        <button type="button" onClick={() => void copy()} className="btn" aria-live="polite">
          {state === "copied" ? "Copied" : state === "failed" ? "Select and copy by hand" : "Copy"}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-paper p-3 font-mono text-xs select-all">
        {text}
      </pre>
    </div>
  );
}
