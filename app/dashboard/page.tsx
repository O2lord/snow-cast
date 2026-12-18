import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signInUrl } from "@/lib/auth/redirect";
import { listCrops } from "@/lib/crops";
import { MAX_FARMS_PER_USER } from "@/lib/farmers";
import { loadFarmViews, type FarmView } from "@/lib/farmer-api";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { AppShell, ShellLoading } from "@/app/_components/AppShell";
import { ForecastCard } from "@/app/_components/ForecastCard";
import { ArrowRightIcon, PlugIcon, PlusIcon, SproutIcon, StarIcon } from "@/app/_components/icons";
import { farmHref } from "@/app/_components/slug";
import { card, errorNotice, panel } from "@/app/_components/ui";

export const metadata = { title: "Overview | Sowcast" };

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function OverviewPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <OverviewContent searchParams={searchParams} />
    </Suspense>
  );
}

async function OverviewContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const user = await getCurrentUser();

  // Not signed in: go straight to the sign-in page, which brings the person back here afterwards.
  if (!user) redirect(signInUrl("/dashboard", params.error));

  let farms: FarmView[] | null = null;
  try {
    farms = await loadFarmViews(mcpDepsFromEnv().store, user.ownerId);
  } catch (e) {
    console.error("[overview] could not load farms:", e instanceof Error ? e.message : "unknown error");
  }

  const cropName = new Map(listCrops().map((c) => [c.crop, c.displayName]));
  const firstName = user.username.split(/\s+/)[0] ?? user.username;

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      <header className="flex flex-col gap-2">
        <h1 className="m-0 font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">Welcome back, {firstName}</h1>
        <p className="m-0 text-muted">Here is how your farms look this week.</p>
      </header>

      {farms === null ? (
        <p className={errorNotice} role="alert">
          Could not load your farms right now. Please reload the page.
        </p>
      ) : farms.length === 0 ? (
        <div className={`${panel} items-start`}>
          <span className="grid size-12 place-items-center rounded-full bg-rain-soft text-rain">
            <SproutIcon size={24} />
          </span>
          <div>
            <h2 className="m-0 text-2xl font-bold">Add your first farm</h2>
            <p className="m-0 mt-1 text-sm text-muted">Tell Sowcast where your farm is to get the 7-day forecast and planting advice.</p>
          </div>
          <Link href="/farms" className="btn btn-primary min-h-11">
            <PlusIcon size={18} />
            Add a farm
          </Link>
        </div>
      ) : (
        <Overview farms={farms} cropName={cropName} />
      )}

      <Link href="/connect" className={`${card} flex-row items-center justify-between`}>
        <span className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-rain-soft text-rain">
            <PlugIcon size={20} />
          </span>
          <span className="flex flex-col">
            <span className="font-semibold">Use Sowcast in Claude or ChatGPT</span>
            <span className="text-sm text-muted">Ask about your farms in your own words.</span>
          </span>
        </span>
        <span className="text-muted">
          <ArrowRightIcon />
        </span>
      </Link>
    </AppShell>
  );
}

function Overview({ farms, cropName }: { farms: FarmView[]; cropName: Map<string, string> }) {
  const main = farms.find((f) => f.isDefault) ?? farms[0];
  const cropCount = farms.reduce((n, f) => n + f.plantings.length, 0);

  return (
    <>
      <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="panel p-4">
          <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Farms</dt>
          <dd className="m-0 mt-1 font-display text-3xl font-bold tabular-nums">
            {farms.length}
            <span className="text-base font-medium text-muted"> / {MAX_FARMS_PER_USER}</span>
          </dd>
        </div>
        <div className="panel p-4">
          <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Crops planted</dt>
          <dd className="m-0 mt-1 font-display text-3xl font-bold tabular-nums">{cropCount}</dd>
        </div>
        <div className="panel col-span-2 p-4 sm:col-span-1">
          <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Default farm</dt>
          <dd className="m-0 mt-1 truncate font-display text-2xl font-bold">{main.name}</dd>
        </div>
      </dl>

      <ForecastCard key={`${main.id}:${main.lat}:${main.lon}`} farmId={main.id} farmName={main.name} />

      <section className="flex flex-col gap-3" aria-labelledby="farms-heading">
        <div className="flex items-center justify-between gap-4">
          <h2 id="farms-heading" className="m-0 text-2xl font-bold">
            Your farms
          </h2>
          <Link href="/farms" className="btn min-h-11">
            Manage farms
          </Link>
        </div>
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
          {farms.map((f) => {
            const crops = [...new Set(f.plantings.map((p) => cropName.get(p.crop) ?? p.crop))];
            return (
              <li key={f.id}>
                <Link href={farmHref(f, farms)} className={`${card} h-full flex-col`}>
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-display text-xl font-bold">{f.name}</span>
                      <span className="truncate text-sm text-muted">{f.zoneLabel}</span>
                    </span>
                    {f.isDefault && (
                      <span className="chip shrink-0 text-gold">
                        <StarIcon size={12} filled />
                        Default
                      </span>
                    )}
                  </span>
                  <span className="text-sm text-muted">
                    {crops.length === 0 ? "No crops yet" : crops.join(", ")}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
