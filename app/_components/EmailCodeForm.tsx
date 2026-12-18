"use client";

import { useState, type FormEvent } from "react";
import { btn, btnPrimary, errorNotice, field, hint, input, okNotice } from "./ui";

type Step = "email" | "code";

async function post(path: string, body: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, message: typeof data.error === "string" ? data.error : "Something went wrong. Please try again." };
    return { ok: true, data };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

/**
 * Email code sign-in, no password: type the email, then the 6-digit code that arrives.
 *  - purpose "signin": signs in (or signs up, the first time) and then goes to `next`.
 *  - purpose "add": adds the email to the account the person is already signed in to, then reloads `next`.
 */
export function EmailCodeForm({ purpose, next }: { purpose: "signin" | "add"; next: string }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function sendCode(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    const res = await post("/api/auth/email/request", { email });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setCode("");
    setStep("code");
    setInfo(`We sent a 6-digit code to ${email.trim()}. It expires after a few minutes. Check your spam folder if it does not arrive.`);
  }

  async function verify(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await post("/api/auth/email/verify", { email, code, purpose });
    if (!res.ok) {
      setBusy(false);
      return setError(res.message);
    }
    // A full page load, so the new session cookie is used by every server component on the next page.
    window.location.assign(next);
  }

  if (step === "email") {
    return (
      <form onSubmit={sendCode} className="flex w-full max-w-sm flex-col gap-3">
        <label className={field}>
          Email address
          <input
            className={input}
            type="email"
            name="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <span className={hint}>
            {purpose === "signin"
              ? "No password. We email you a code. New here? The same step creates your account."
              : "We email you a code to prove the address is yours."}
          </span>
        </label>
        {error && (
          <p className={errorNotice} role="alert">
            {error}
          </p>
        )}
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "Sending…" : "Email me a code"}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="flex w-full max-w-sm flex-col gap-3">
      {info && <p className={okNotice}>{info}</p>}
      <label className={field}>
        6-digit code
        <input
          className={`${input} tracking-[0.4em]`}
          type="text"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          placeholder="123456"
          required
          maxLength={7}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error && (
        <p className={errorNotice} role="alert">
          {error}
        </p>
      )}
      <button type="submit" className={btnPrimary} disabled={busy || code.replace(/\s+/g, "").length !== 6}>
        {busy ? "Checking…" : purpose === "signin" ? "Sign in" : "Add this email"}
      </button>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={busy} onClick={() => void sendCode()}>
          Send a new code
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => {
            setStep("email");
            setError(null);
            setInfo(null);
          }}
        >
          Use a different email
        </button>
      </div>
    </form>
  );
}
