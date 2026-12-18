"use client";

import { useState, type FormEvent } from "react";
import { MAX_MESSAGE, MAX_NAME, MAX_ORGANISATION, PARTNER_KINDS, type PartnerKind } from "@/lib/partner-kinds";
import { btnPrimary, errorNotice, field, hint, input, okNotice } from "./ui";
import { Combobox, type Option } from "./Combobox";

const KIND_OPTIONS: Option[] = Object.entries(PARTNER_KINDS).map(([value, label]) => ({ value, label }));

type Status = "idle" | "sending" | "sent";

/**
 * The "Partner with us" form. Saves to /api/partners. If that fails and a contact address is configured,
 * the error also offers a ready-made email, so a visitor is never left with a dead end.
 */
export function PartnerForm({ contactEmail }: { contactEmail: string | null }) {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", organisation: "", email: "", kind: "" as PartnerKind | "", message: "", website: "" });

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const mailto = contactEmail
    ? `mailto:${contactEmail}?subject=${encodeURIComponent("Partnering with Sowcast")}&body=${encodeURIComponent(
        `${form.message}\n\n${form.name}${form.organisation ? `, ${form.organisation}` : ""}`.trim(),
      )}`
    : null;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (status === "sending") return;
    if (!form.kind) return setError("Please choose what describes you best.");
    setStatus("sending");
    setError(null);
    try {
      const res = await fetch("/api/partners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setStatus("idle");
        return setError(data.error ?? "Something went wrong. Please try again.");
      }
      setStatus("sent");
    } catch {
      setStatus("idle");
      setError("Could not reach the server. Check your connection and try again.");
    }
  }

  if (status === "sent") {
    return (
      <p className={okNotice} role="status">
        Thank you. We have your message and will reply to {form.email.trim()}.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-4" noValidate={false}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={field}>
          Your name
          <input className={input} name="name" autoComplete="name" required maxLength={MAX_NAME} value={form.name} onChange={set("name")} />
        </label>
        <label className={field}>
          <span>
            Organisation <span className="font-normal text-muted">(if any)</span>
          </span>
          <input
            className={input}
            name="organisation"
            autoComplete="organization"
            maxLength={MAX_ORGANISATION}
            value={form.organisation}
            onChange={set("organisation")}
          />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={field}>
          Email
          <input
            className={input}
            type="email"
            name="email"
            inputMode="email"
            autoComplete="email"
            required
            maxLength={254}
            value={form.email}
            onChange={set("email")}
          />
        </label>
        <Combobox
          label="I am"
          value={form.kind}
          onChange={(v) => setForm((f) => ({ ...f, kind: v as PartnerKind }))}
          options={KIND_OPTIONS}
          placeholder="Choose one"
        />
      </div>
      <label className={field}>
        How would you like to work with Sowcast?
        <textarea
          className={`${input} min-h-32 resize-y`}
          name="message"
          required
          maxLength={MAX_MESSAGE}
          value={form.message}
          onChange={set("message")}
        />
        <span className={hint}>For example: a pilot with your farmers, a location to try it in, or a question about the data.</span>
      </label>

      {/* Trap for bots. People never see or reach it; a value here means the request is thrown away. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Leave this empty
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
        </label>
      </div>

      {error && (
        <p className={errorNotice} role="alert">
          {error}
          {mailto && (
            <>
              {" "}
              <a href={mailto} className="font-medium underline underline-offset-2">
                Email us instead
              </a>
              .
            </>
          )}
        </p>
      )}
      <div>
        <button type="submit" className={btnPrimary} disabled={status === "sending"}>
          {status === "sending" ? "Sending…" : "Send message"}
        </button>
      </div>
    </form>
  );
}
