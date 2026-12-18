import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signInUrl } from "@/lib/auth/redirect";
import { listCrops } from "@/lib/crops";
import { MAX_FARMS_PER_USER } from "@/lib/farmers";
import { loadFarmViews, type FarmView } from "@/lib/farmer-api";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { AppShell, ShellLoading } from "@/app/_components/AppShell";
import { FarmsList } from "@/app/_components/FarmsList";
import { errorNotice } from "@/app/_components/ui";

export const metadata = { title: "Farms | Sowcast" };

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function FarmsPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <FarmsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function FarmsContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const user = await getCurrentUser();

  if (!user) redirect(signInUrl("/farms", params.error));

  let farms: FarmView[] | null = null;
  try {
    farms = await loadFarmViews(mcpDepsFromEnv().store, user.ownerId);
  } catch (e) {
    console.error("[farms] could not load farms:", e instanceof Error ? e.message : "unknown error");
  }

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      {farms === null ? (
        <p className={errorNotice} role="alert">
          Could not load your farms right now. Please reload the page.
        </p>
      ) : (
        <FarmsList
          farms={farms}
          crops={listCrops().map((c) => ({ crop: c.crop, displayName: c.displayName }))}
          maxFarms={MAX_FARMS_PER_USER}
        />
      )}
    </AppShell>
  );
}
