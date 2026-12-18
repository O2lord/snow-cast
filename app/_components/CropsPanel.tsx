"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { FarmView, PlantingView } from "@/lib/farmer-api";
import { callTool, formatDay } from "./api";
import { Combobox } from "./Combobox";
import { DeleteButton } from "./FarmForms";
import { PencilIcon, PlusIcon } from "./icons";
import { Modal } from "./Modal";
import type { AdviceResult, CropOption, PlantingAdvice, SeasonCrop, SeasonResult, WriteResult } from "./types";
import { btn, btnPrimary, errorNotice, field, hint, input, panel } from "./ui";

const WATER_OPTIONS = [
  { value: "auto", label: "Let Sowcast decide" },
  { value: "yes", label: "Yes (irrigation or fadama)" },
  { value: "no", label: "No, rain only" },
];

const SEVERITY_LABEL = { warning: "Warning", watch: "Watch", info: "Note" } as const;
const SEVERITY_STYLE = {
  warning: "border-[color-mix(in_srgb,var(--gold)_60%,transparent)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)]",
  watch: "border-rain bg-rain-soft",
  info: "border-line bg-paper",
} as const;

type AdviceState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; byId: Record<string, PlantingAdvice> }
  | { status: "error"; message: string };

// Mount this with a key that changes when the farm or its crops change, so the advice is fetched again.
// The "Record a planting" popup is opened from the farm page's header (recording / onRecording),
// from the empty state, or by tapping a crop under "Plant now", which fills it in.
export function CropsPanel({
  farm,
  otherFarms,
  crops,
  today,
  recording,
  onRecording,
  onChanged,
  onNotice,
}: {
  farm: FarmView;
  otherFarms: FarmView[];
  crops: CropOption[];
  today: string;
  recording: boolean;
  onRecording: (open: boolean) => void;
  onChanged: () => void;
  onNotice: (message: string) => void;
}) {
  const [prefill, setPrefill] = useState<string | null>(null);
  const [advice, setAdvice] = useState<AdviceState>(farm.plantings.length === 0 ? { status: "idle" } : { status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const cropName = (id: string) => crops.find((c) => c.crop === id)?.displayName ?? id;

  const hasPlantings = farm.plantings.length > 0;
  useEffect(() => {
    if (!hasPlantings) return;
    let cancelled = false;
    void callTool<AdviceResult>("get_crop_stage_advice", { farmer_id: farm.id }).then((res) => {
      if (cancelled) return;
      if (!res.ok) return setAdvice({ status: "error", message: res.message });
      const byId: Record<string, PlantingAdvice> = {};
      for (const a of res.data.advice) if (a.plantingId) byId[a.plantingId] = a;
      setAdvice({ status: "ready", byId });
    });
    return () => {
      cancelled = true;
    };
  }, [farm.id, hasPlantings, attempt]);

  function retry(): void {
    setAdvice({ status: "loading" });
    setAttempt((n) => n + 1);
  }

  const anyDraft = advice.status === "ready" && Object.values(advice.byId).some((a) => a.calendarIsDraft);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
      <section className="flex flex-col gap-4" aria-labelledby="crops-heading">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="crops-heading" className="m-0 font-display text-2xl font-bold">
            Your crops
          </h2>
          <span className="text-sm text-muted tabular-nums">
            {farm.plantings.length} on {farm.name}
          </span>
        </div>
        {!hasPlantings ? (
          <div className="panel flex flex-col items-start gap-3 border-dashed p-6">
            <p className="m-0 font-display text-lg font-semibold">Nothing planted yet</p>
            <p className="m-0 max-w-md text-sm text-muted">
              Record what you planted and Sowcast will follow it from sowing to harvest, and warn you when the forecast threatens it.
            </p>
            <button type="button" className={btnPrimary} onClick={() => onRecording(true)}>
              <PlusIcon size={18} />
              Record a planting
            </button>
          </div>
        ) : (
          <>
            {advice.status === "error" && (
              <div className="flex flex-col items-start gap-3">
                <p className={errorNotice} role="alert">
                  Could not load the stage advice. {advice.message}
                </p>
                <button type="button" className={btn} onClick={retry}>
                  Try again
                </button>
              </div>
            )}
            {advice.status === "loading" && <p className="m-0 text-sm text-muted">Checking your crops against the forecast…</p>}
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {farm.plantings.map((p) => (
                <PlantingRow
                  key={p.id}
                  planting={p}
                  name={cropName(p.crop)}
                  advice={advice.status === "ready" ? advice.byId[p.id] : undefined}
                  farm={farm}
                  otherFarms={otherFarms}
                  crops={crops}
                  onChanged={onChanged}
                  onNotice={onNotice}
                />
              ))}
            </ul>
            {anyDraft && (
              <p className="m-0 text-xs text-muted">
                Crop timings are a draft that an agronomist has not reviewed yet. Use them as a guide and check with your extension agent.
              </p>
            )}
          </>
        )}
      </section>

      <aside className="flex flex-col gap-6 lg:sticky lg:top-24" aria-label="Plant a crop">
        <SeasonPicks
          farmId={farm.id}
          onPick={(crop) => {
            setPrefill(crop);
            onRecording(true);
          }}
        />
      </aside>

      <Modal
        open={recording}
        onClose={() => {
          onRecording(false);
          setPrefill(null);
        }}
        title={`Record a planting on ${farm.name}`}
      >
        <AddCropForm
          key={prefill ?? "none"}
          farm={farm}
          crops={crops}
          today={today}
          initialCrop={prefill}
          onCancel={() => {
            onRecording(false);
            setPrefill(null);
          }}
          onAdded={(message) => {
            onRecording(false);
            setPrefill(null);
            onNotice(message);
            onChanged();
          }}
        />
      </Modal>
    </div>
  );
}

function SeasonPicks({ farmId, onPick }: { farmId: string; onPick: (crop: string) => void }) {
  const [state, setState] = useState<{ status: "loading" } | { status: "ready"; data: SeasonResult } | { status: "error" }>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    void callTool<SeasonResult>("get_crops_in_season", { farmer_id: farmId }).then((res) => {
      if (!cancelled) setState(res.ok ? { status: "ready", data: res.data } : { status: "error" });
    });
    return () => {
      cancelled = true;
    };
  }, [farmId]);

  if (state.status === "error") return null; // a nice-to-have: the rest of the page works without it
  if (state.status === "loading") return <p className="m-0 text-sm text-muted">Checking what can be planted now…</p>;

  const { rainFed, needsIrrigation, notes } = state.data;
  const chip = "pill h-auto min-h-0 flex-col items-start gap-0 rounded-xl py-2 text-left";
  const group = (title: string, items: SeasonCrop[]) => (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-xs font-semibold uppercase tracking-[0.12em] text-muted">{title}</h3>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {items.map((c) => (
          <li key={`${c.crop}-${c.window}`}>
            <button type="button" className={chip} onClick={() => onPick(c.crop)}>
              <span className="font-semibold">{c.name}</span>
              <span className="text-xs font-normal text-muted">{c.window}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <section className={panel} aria-labelledby="season-heading">
      <h2 id="season-heading" className="m-0 font-display text-xl font-bold">
        Plant now
      </h2>
      {rainFed.length > 0 && group("With the rain", rainFed)}
      {needsIrrigation.length > 0 && group("If you can water (irrigation or fadama)", needsIrrigation)}
      {rainFed.length === 0 && needsIrrigation.length === 0 && <p className="m-0 text-sm text-muted">No crop is in its usual sowing window right now.</p>}
      {notes.map((n) => (
        <p key={n} className="m-0 text-xs text-muted">
          {n}
        </p>
      ))}
      {(rainFed.length > 0 || needsIrrigation.length > 0) && <p className={hint}>Tap a crop to record that you planted it.</p>}
    </section>
  );
}

function AddCropForm({
  farm,
  crops,
  today,
  initialCrop,
  onAdded,
  onCancel,
}: {
  farm: FarmView;
  crops: CropOption[];
  today: string;
  initialCrop: string | null;
  onAdded: (message: string) => void;
  onCancel: () => void;
}) {
  const [crop, setCrop] = useState(initialCrop ?? "");
  const [date, setDate] = useState(today);
  const [water, setWater] = useState<"auto" | "yes" | "no">("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (crop === "") return setError("Pick a crop.");
    if (date === "") return setError("Pick the planting date.");

    setBusy(true);
    const body: Record<string, unknown> = { farmer_id: farm.id, crop, planted_on: date };
    if (water !== "auto") body.irrigated = water === "yes";
    const res = await callTool<WriteResult>("register_planting", body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    onAdded([res.data.message ?? "Saved.", ...(res.data.warnings ?? [])].join(" "));
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <Combobox
          label="Crop"
          value={crop}
          onChange={setCrop}
          options={crops.map((c) => ({ value: c.crop, label: c.displayName }))}
          placeholder="Choose a crop"
          searchPlaceholder="Search crops"
          searchable
        />
        <label className={field}>
          Planting date
          <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <Combobox label="Do you water it?" value={water} onChange={(v) => setWater(v as "auto" | "yes" | "no")} options={WATER_OPTIONS} />
      </div>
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
          {busy ? "Saving…" : `Add to ${farm.name}`}
        </button>
      </div>
    </form>
  );
}

function PlantingRow({
  planting,
  name,
  advice,
  farm,
  otherFarms,
  crops,
  onChanged,
  onNotice,
}: {
  planting: PlantingView;
  name: string;
  advice: PlantingAdvice | undefined;
  farm: FarmView;
  otherFarms: FarmView[];
  crops: CropOption[];
  onChanged: () => void;
  onNotice: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const alerts = advice?.items.filter((i) => i.code !== "DRAFT_CALENDAR") ?? [];
  const accent = alerts.some((i) => i.severity === "warning") ? "var(--gold)" : "var(--rain)";

  return (
    <li className="panel relative flex flex-col gap-4 overflow-hidden p-5 pl-6 sm:p-6 sm:pl-7">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5" style={{ background: accent }} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 font-display text-2xl font-bold leading-tight">{name}</h3>
          <p className="m-0 mt-2 flex flex-wrap gap-2">
            <span className="chip">Planted {formatDay(planting.plantedOn)}</span>
            <span className="chip">{planting.irrigated ? "Watered" : "Rain only"}</span>
          </p>
        </div>
        <div className="-mr-2 -mt-2 flex shrink-0 gap-0.5">
          <button type="button" className="icon-btn" onClick={() => setEditing(true)} aria-label={`Edit ${name}`} title="Edit">
            <PencilIcon />
          </button>
          <DeleteButton
            label={`Delete ${name}`}
            warning={`This permanently deletes your ${name} planting of ${formatDay(planting.plantedOn)} on ${farm.name}. It cannot be undone.`}
            tool="delete_planting"
            input={{ planting_id: planting.id, farmer_id: farm.id }}
            onDeleted={(message) => {
              onNotice(message);
              onChanged();
            }}
          />
        </div>
      </div>

      {advice && <AdviceBlock advice={advice} plantedOn={planting.plantedOn} />}

      {alerts.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {alerts.map((i) => (
            <li key={i.code} className={`rounded-lg border p-3 text-sm ${SEVERITY_STYLE[i.severity]}`}>
              <strong>{SEVERITY_LABEL[i.severity]}: </strong>
              {i.message}
            </li>
          ))}
        </ul>
      )}

      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${name}`}>
        <EditPlantingForm
          planting={planting}
          farm={farm}
          otherFarms={otherFarms}
          crops={crops}
          onCancel={() => setEditing(false)}
          onSaved={(message) => {
            setEditing(false);
            onNotice(message);
            onChanged();
          }}
        />
      </Modal>
    </li>
  );
}

function AdviceBlock({ advice, plantedOn }: { advice: PlantingAdvice; plantedOn: string }) {
  const hw = advice.harvestWindow;
  const harvest = hw ? `${formatDay(hw.earliest)} to ${formatDay(hw.latest)}` : null;
  // How far along the crop is, from planting day to the earliest expected harvest.
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const total = hw ? (day(hw.earliest) - day(plantedOn)) / 86_400_000 : 0;
  const pct = advice.daysAfterPlanting !== null && total > 0 ? Math.min(Math.max(advice.daysAfterPlanting / total, 0), 1) * 100 : 0;

  return (
    <div className="flex flex-col gap-4 text-sm">
      {advice.status === "growing" && advice.stage && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="m-0 font-display text-lg font-semibold leading-snug">{advice.stage.name}</p>
            <p className="m-0 shrink-0 text-muted tabular-nums">Day {advice.daysAfterPlanting}</p>
          </div>
          {hw && (
            <div
              className="progress"
              role="progressbar"
              aria-label="Progress to harvest"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              <span style={{ width: `${Math.max(pct, 2)}%` }} />
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted">
            <span>{advice.nextStage ? `Next: ${advice.nextStage.name}, in about ${advice.nextStage.daysAway} days` : "Final stage"}</span>
            {harvest && <span>Harvest {harvest}</span>}
          </div>
        </div>
      )}
      {advice.status === "not_planted_yet" && advice.daysAfterPlanting !== null && (
        <p className="m-0">Not planted yet: the planting date is {Math.abs(advice.daysAfterPlanting)} days away.</p>
      )}
      {advice.status === "past_expected_harvest" && <p className="m-0">This crop is past its expected harvest period.</p>}
      {harvest && advice.status !== "past_expected_harvest" && advice.status !== "growing" && <p className="m-0 text-muted">Expected harvest: {harvest}.</p>}
      {advice.stageActions.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-xs font-semibold uppercase tracking-[0.12em] text-muted">To do now</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {advice.stageActions.map((a) => (
              <li key={a} className="flex gap-2.5">
                <span aria-hidden="true" className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-rain" />
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EditPlantingForm({
  planting,
  farm,
  otherFarms,
  crops,
  onSaved,
  onCancel,
}: {
  planting: PlantingView;
  farm: FarmView;
  otherFarms: FarmView[];
  crops: CropOption[];
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [crop, setCrop] = useState(planting.crop);
  const [date, setDate] = useState(planting.plantedOn);
  const [irrigated, setIrrigated] = useState(planting.irrigated);
  const [moveTo, setMoveTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A planting moves to a farm by its name, so a farm with no name cannot be picked (name it first with Edit farm).
  const targets = otherFarms.filter((f) => f.named);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const body: Record<string, unknown> = { planting_id: planting.id, farmer_id: farm.id };
    if (crop !== planting.crop) body.crop = crop;
    if (date !== planting.plantedOn) body.planted_on = date;
    if (irrigated !== planting.irrigated) body.irrigated = irrigated;
    if (moveTo !== "") body.move_to_farm = moveTo;
    if (Object.keys(body).length === 2) return setError("Change something first.");

    setBusy(true);
    const res = await callTool<WriteResult>("update_planting", body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    onSaved([res.data.message ?? "Saved.", ...(res.data.warnings ?? [])].join(" "));
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <Combobox
        label="Crop"
        value={crop}
        onChange={setCrop}
        options={crops.map((c) => ({ value: c.crop, label: c.displayName }))}
        searchPlaceholder="Search crops"
        searchable
      />
      <label className={field}>
        Planting date
        <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
        <input type="checkbox" className="size-5" checked={irrigated} onChange={(e) => setIrrigated(e.target.checked)} />
        I water this crop (irrigation or fadama)
      </label>
      {targets.length > 0 && (
        <>
          <Combobox
            label="Move to another farm"
            value={moveTo}
            onChange={setMoveTo}
            options={[{ value: "", label: `Keep it on ${farm.name}` }, ...targets.map((f) => ({ value: f.name, label: f.name }))]}
          />
          <span className={hint}>Recorded it on the wrong farm? Pick the right one here.</span>
        </>
      )}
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
