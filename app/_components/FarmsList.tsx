"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FarmView } from "@/lib/farmer-api";
import { AddFarmForm } from "./FarmForms";
import { clearFlash, peekFlash, setFlash } from "./flash";
import { ArrowRightIcon, PlusIcon, StarIcon } from "./icons";
import { Modal } from "./Modal";
import { farmHref } from "./slug";
import type { CropOption } from "./types";
import { card, okNotice } from "./ui";

// The Farms page: one card per farm, and a card to add another. A card opens that farm's page.
export function FarmsList({
  farms,
  crops,
  maxFarms,
}: {
  farms: FarmView[];
  crops: CropOption[];
  maxFarms: number;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(peekFlash);
  useEffect(() => clearFlash(), []);

  const cropName = (id: string) => crops.find((c) => c.crop === id)?.displayName ?? id;
  const canAdd = farms.length < maxFarms;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">Farms</h1>
          <p className="m-0 mt-2 text-muted tabular-nums">
            {farms.length} of {maxFarms} farms. Pick one to see its forecast and crops.
          </p>
        </div>
      </header>

      {notice && (
        <p className={okNotice} aria-live="polite">
          {notice}
        </p>
      )}

      <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
        {farms.map((f) => {
          const names = [...new Set(f.plantings.map((p) => cropName(p.crop)))];
          return (
            <li key={f.id}>
              <Link href={farmHref(f, farms)} className={`${card} group h-full min-h-44 flex-col justify-between p-5`}>
                <span className="flex flex-col gap-1">
                  <span className="flex items-start justify-between gap-3">
                    <span className="truncate font-display text-2xl font-bold leading-tight">{f.name}</span>
                    {f.isDefault && (
                      <span className="chip shrink-0 text-gold">
                        <StarIcon size={12} filled />
                        Default
                      </span>
                    )}
                  </span>
                  <span className="truncate text-sm text-muted">{f.zoneLabel}</span>
                </span>
                <span className="flex items-end justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">
                      {f.plantings.length === 1 ? "1 crop" : `${f.plantings.length} crops`}
                    </span>
                    <span className="truncate text-sm">{names.length === 0 ? "Nothing planted yet" : names.join(", ")}</span>
                  </span>
                  <span className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-rain">
                    <ArrowRightIcon />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}

        {canAdd && (
          <li>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex h-full min-h-44 w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-transparent p-5 text-muted transition-colors hover:border-rain hover:text-rain"
            >
              <span className="grid size-12 place-items-center rounded-full bg-rain-soft text-rain">
                <PlusIcon size={22} />
              </span>
              <span className="font-semibold">Add a farm</span>
              <span className="text-xs tabular-nums">
                {farms.length} of {maxFarms} used
              </span>
            </button>
          </li>
        )}
      </ul>

      {!canAdd && <p className="m-0 text-sm text-muted">You have reached the limit of {maxFarms} farms. Delete one to add another.</p>}

      <Modal open={adding} onClose={() => setAdding(false)} title={farms.length === 0 ? "Add your farm" : "Add another farm"}>
        <AddFarmForm
          framed={false}
          farms={farms}
          maxFarms={maxFarms}
          onCancel={() => setAdding(false)}
          onAdded={(id, message) => {
            setAdding(false);
            if (id) {
              // Open the new farm's page. Its address by id redirects to the address by name.
              setFlash(message);
              router.push(`/farms/${encodeURIComponent(id)}`);
            } else {
              setNotice(message);
            }
            router.refresh();
          }}
        />
      </Modal>
    </div>
  );
}
