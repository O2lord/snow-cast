"use client";

import { useState, type FormEvent } from "react";
import type { FarmView } from "@/lib/farmer-api";
import { callTool } from "./api";
import { TrashIcon } from "./icons";
import { Modal } from "./Modal";
import { PlacePicker, placeInput, type PlaceChoice } from "./PlacePicker";
import type { WriteResult } from "./types";
import { btn, btnPrimary, errorNotice, field, hint, input, panel } from "./ui";

export function AddFarmForm({
  farms,
  maxFarms,
  onAdded,
  onCancel,
  framed = true,
}: {
  farms: FarmView[];
  maxFarms: number;
  onAdded: (farmId: string | null, message: string) => void;
  onCancel?: () => void;
  framed?: boolean; // false inside a popup, which supplies its own card and title
}) {
  const [name, setName] = useState("");
  const [place, setPlace] = useState<PlaceChoice>({ mode: "none" });
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const atLimit = farms.length >= maxFarms;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const picked = placeInput(place, lat, lon);
    if ("error" in picked) return setError(picked.error);
    if (picked.input === null) return setError("Search for the place and pick it from the list, so Sowcast knows which one you mean.");

    // A town name doubles as the farm's name, as in Discord.
    const farmName = name.trim() || (place.mode === "place" ? place.name : "");
    if (farmName === "") return setError("Give the farm a name, so Sowcast can tell your farms apart.");
    // register_farmer moves a farm that already has this name. Adding must never do that by accident.
    if (farms.some((f) => f.named && f.name.toLowerCase() === farmName.toLowerCase())) {
      return setError(`You already have a farm called "${farmName}". Use Edit on that farm to change it, or pick another name.`);
    }

    setBusy(true);
    const res = await callTool<WriteResult>("register_farmer", { ...picked.input, name: farmName });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    onAdded(res.data.farmer_id ?? null, `Added the farm "${farmName}".`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className={framed ? panel : "flex flex-col gap-4"}>
      {framed && <h2 className="m-0 text-xl font-semibold">{farms.length === 0 ? "Add your farm" : "Add another farm"}</h2>}
      {farms.length === 0 && (
        <p className="m-0 text-sm text-muted">
          Tell Sowcast where your farm is. Then you can record what you planted and see the forecast for your own land.
        </p>
      )}
      {atLimit && <p className={errorNotice}>You have {maxFarms} farms, the most one account may have. Delete one to add another.</p>}
      <label className={field}>
        Farm name
        <input
          className={input}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={place.mode === "place" ? place.name : "for example: Kano farm"}
        />
        <span className={hint}>Left empty, the town&apos;s name is used.</span>
      </label>
      <PlacePicker value={place} onChange={setPlace} lat={lat} lon={lon} onLat={setLat} onLon={setLon} />
      {error && (
        <p className={errorNotice} role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        {onCancel && (
          <button type="button" className={btn} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
        <button type="submit" className={btnPrimary} disabled={busy || atLimit}>
          {busy ? "Adding…" : "Add farm"}
        </button>
      </div>
    </form>
  );
}

export function EditFarmForm({
  farm,
  onSaved,
  onCancel,
}: {
  farm: FarmView;
  /** `renamedTo` is the farm's new name when the name changed, so the page can move to the farm's new address. */
  onSaved: (message: string, renamedTo: string | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(farm.named ? farm.name : "");
  const [place, setPlace] = useState<PlaceChoice>({ mode: "none" });
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const body: Record<string, unknown> = { farmer_id: farm.id };
    const newName = name.trim();
    if (newName !== "" && newName !== farm.name) body.new_name = newName;
    const picked = placeInput(place, lat, lon);
    if ("error" in picked) return setError(picked.error);
    if (picked.input !== null) Object.assign(body, picked.input);
    if (body.new_name === undefined && picked.input === null) return setError("Change the name or the location first.");

    setBusy(true);
    const res = await callTool<WriteResult>("update_farm", body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    onSaved(res.data.message ?? "Saved.", typeof body.new_name === "string" ? body.new_name : null);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <label className={field}>
        Farm name
        <input className={input} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Give the farm a name" />
      </label>
      <PlacePicker value={place} onChange={setPlace} lat={lat} lon={lon} onLat={setLat} onLon={setLon} keepLabel="Keep it where it is" />
      {place.mode !== "none" && <p className={hint}>Moving a farm makes it your default farm. Its crops stay on it.</p>}
      {error && (
        <p className={errorNotice} role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" className={btn} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

// Delete with a clear "are you sure". The server also refuses a delete that is not marked confirmed, so this
// button is the person's confirmation, not the only safeguard.
export function DeleteButton({
  label,
  warning,
  tool,
  input: toolInput,
  onDeleted,
}: {
  label: string;
  warning: string;
  tool: "delete_farm" | "delete_planting";
  input: Record<string, unknown>;
  onDeleted: (message: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onConfirm(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await callTool<WriteResult>(tool, { ...toolInput, confirm: true });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setAsking(false);
    onDeleted(res.data.message ?? "Deleted.");
  }

  return (
    <>
      <button type="button" className="icon-btn" data-danger="true" onClick={() => setAsking(true)} aria-label={label} title={label}>
        <TrashIcon />
      </button>
      <Modal open={asking} onClose={() => !busy && setAsking(false)} title={label}>
        <p className="m-0 text-[0.95rem] text-muted">{warning}</p>
        {error && (
          <p className={errorNotice} role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className={btn} onClick={() => setAsking(false)} disabled={busy}>
            Keep it
          </button>
          <button type="button" className={`${btn} border-gold bg-gold text-white hover:bg-gold/90`} onClick={() => void onConfirm()} disabled={busy}>
            {busy ? "Deleting…" : "Yes, delete"}
          </button>
        </div>
      </Modal>
    </>
  );
}
