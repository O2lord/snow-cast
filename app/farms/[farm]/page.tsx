import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signInUrl } from "@/lib/auth/redirect";
import { listCrops } from "@/lib/crops";
import { todayInLagos } from "@/lib/dates";
import { loadFarmViews, type FarmView } from "@/lib/farmer-api";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { AppShell, ShellLoading } from "@/app/_components/AppShell";
import { FarmDetailView } from "@/app/_components/FarmDetailView";
import { farmHref, findFarm } from "@/app/_components/slug";
import { errorNotice, panel } from "@/app/_components/ui";

export const metadata = { title: "Farm | Sowcast" };

type Params = Promise<{ farm: string }>;

export default function FarmPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <FarmContent params={params} />
    </Suspense>
  );
}

async function FarmContent({ params }: { params: Params }) {
  // Slugs and ids are plain ASCII, so the segment is compared as it comes.
  const segment = (await params).farm;
  const user = await getCurrentUser();

  if (!user) redirect(signInUrl("/farms"));

  let farms: FarmView[] | null = null;
  try {
    farms = await loadFarmViews(mcpDepsFromEnv().store, user.ownerId);
  } catch (e) {
    console.error("[farm] could not load farms:", e instanceof Error ? e.message : "unknown error");
  }

  if (farms === null) {
    return (
      <AppShell username={user.username} isAdmin={user.isAdmin}>
        <p className={errorNotice} role="alert">
          Could not load your farms right now. Please reload the page.
        </p>
      </AppShell>
    );
  }

  const found = findFarm(segment, farms);

  // Reached by id (a new farm, a renamed one, an old link): move to the address by name.
  if (found && !found.canonical) redirect(farmHref(found.farm, farms));

  if (!found) {
    return (
      <AppShell username={user.username} isAdmin={user.isAdmin}>
        <div className={`${panel} items-start`}>
          <h1 className="m-0 font-display text-3xl font-bold">Farm not found</h1>
          <p className="m-0 text-sm text-muted">This farm does not exist, or it was renamed or deleted.</p>
          <Link href="/farms" className="btn btn-primary min-h-11">
            See all farms
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      <FarmDetailView
        farm={found.farm}
        farms={farms}
        crops={listCrops().map((c) => ({ crop: c.crop, displayName: c.displayName }))}
        today={todayInLagos()}
      />
    </AppShell>
  );
}
