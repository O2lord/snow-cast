"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FarmView } from "@/lib/farmer-api";
import { callTool } from "./api";
import { CropsPanel } from "./CropsPanel";
import { DeleteButton, EditFarmForm } from "./FarmForms";
import { ForecastCard } from "./ForecastCard";
import { clearFlash, peekFlash, setFlash } from "./flash";
import { PencilIcon, PlusIcon, StarIcon } from "./icons";
import { Modal } from "./Modal";
import { farmHref } from "./slug";
import type { CropOption, WriteResult } from "./types";
import { btn, btnPrimary, errorNotice, okNotice } from "./ui";

// One farm's page: name and actions on top, then the forecast, then its crops.
export function FarmDetailView({
  farm,
  farms,
  crops,
  today,
}: {
  farm: FarmView;
  farms: FarmView[];
  crops: CropOption[];
  today: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [settingDefault, setSettingDefault] = useState(false);
  const [notice, setNotice] = useState<string | null>(peekFlash);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => clearFlash(), []);

  const changed = () => router.refresh();

  async function makeDefault(): Promise<void> {
    if (settingDefault) return;
    setSettingDefault(true);
    setProblem(null);
    const res = await callTool<WriteResult>("update_farm", { farmer_id: farm.id, make_default: true });
    setSettingDefault(false);
    if (!res.ok) return setProblem(res.message);
    setNotice(`"${farm.name}" is now your default farm.`);
    changed();
  }

  const signature = farm.plantings.map((p) => `${p.id}:${p.crop}:${p.plantedOn}:${p.irrigated}`).join("|");
  const otherFarms = farms.filter((f) => f.id !== farm.id);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="m-0 flex list-none items-center gap-2 p-0 text-muted">
          <li>
            <Link href="/farms" className="text-muted no-underline hover:text-ink">
              Farms
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="truncate font-medium text-ink" aria-current="page">
            {farm.name}
          </li>
        </ol>
      </nav>

      {notice && (
        <p className={okNotice} aria-live="polite">
          {notice}
        </p>
      )}
      {problem && (
        <p className={errorNotice} role="alert">
          {problem}
        </p>
      )}

      <header className="flex flex-col gap-5" aria-labelledby="farm-heading">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 id="farm-heading" className="m-0 break-words font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">
                {farm.name}
              </h1>
              {farm.isDefault && (
                <span className="chip text-gold">
                  <StarIcon size={13} filled />
                  Default farm
                </span>
              )}
            </div>
            <p className="m-0 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" />
                <circle cx="12" cy="9" r="2.5" />
              </svg>
              <span>{farm.zoneLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {farm.lat.toFixed(2)}, {farm.lon.toFixed(2)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" className="icon-btn" data-outlined="true" onClick={() => setEditing(true)} aria-label="Edit farm" title="Edit farm">
              <PencilIcon />
            </button>
            <DeleteButton
              label="Delete farm"
              warning={`This permanently deletes the farm "${farm.name}" and its ${
                farm.plantings.length === 1 ? "1 crop record" : `${farm.plantings.length} crop records`
              }. It cannot be undone.`}
              tool="delete_farm"
              input={{ farmer_id: farm.id }}
              onDeleted={(message) => {
                setFlash(message);
                router.push("/farms");
                router.refresh();
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnPrimary} onClick={() => setRecording(true)}>
            <PlusIcon size={18} />
            Record a planting
          </button>
          {!farm.isDefault && (
            <button type="button" className={btn} onClick={() => void makeDefault()} disabled={settingDefault}>
              <StarIcon size={16} />
              {settingDefault ? "Saving…" : "Make default"}
            </button>
          )}
        </div>
      </header>

      <ForecastCard key={`${farm.id}:${farm.lat}:${farm.lon}`} farmId={farm.id} farmName={farm.name} />

      <CropsPanel
        key={`${farm.id}:${signature}`}
        farm={farm}
        otherFarms={otherFarms}
        crops={crops}
        today={today}
        recording={recording}
        onRecording={setRecording}
        onChanged={changed}
        onNotice={setNotice}
      />

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit farm">
        <EditFarmForm
          farm={farm}
          onCancel={() => setEditing(false)}
          onSaved={(message, renamedTo) => {
            setEditing(false);
            if (renamedTo === null) {
              setNotice(message);
              changed();
              return;
            }
            // A new name means a new address: go there, and show the message on arrival.
            const renamed = { ...farm, name: renamedTo, named: true };
            setFlash(message);
            router.replace(farmHref(renamed, farms.map((f) => (f.id === farm.id ? renamed : f))));
            router.refresh();
          }}
        />
      </Modal>
    </div>
  );
}
