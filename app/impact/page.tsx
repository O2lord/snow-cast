import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell, ShellLoading } from "../_components/AppShell";
import { ImpactStats } from "../_components/ImpactStats";
import { RiskMap } from "../_components/RiskMap";
import { getCurrentUser } from "@/lib/auth/current-user";

export const metadata: Metadata = {
  title: "Weather risk by LGA | Sowcast",
  description: "Heat, heavy rain and dry-spell levels for Nigeria's local government areas, graded from a 7-day forecast.",
};

// Public page. Signed in, it sits inside the app frame (app bar and sidebar) like the other pages, so there is a way
// back; signed out, it keeps its own small header with a link to sign in.
async function ImpactContent() {
  const user = await getCurrentUser();

  const intro = (
    <div className="flex flex-col gap-2">
      <h1 className="m-0 text-3xl font-bold sm:text-4xl">Weather risk by LGA</h1>
      <p className="m-0 max-w-[42rem] text-muted">
        Levels come from a 7-day model forecast for the centre of each local government area. They are not readings from sensors, and they
        are not about any one farm. The thresholds have not yet been reviewed by an agronomist.
      </p>
    </div>
  );
  const credits = <p className="m-0 text-sm text-muted">Forecasts from Open-Meteo. LGA boundaries: OCHA and OSGOF, via HDX.</p>;

  if (user) {
    return (
      <AppShell username={user.username} isAdmin={user.isAdmin}>
        {intro}
        <ImpactStats />
        <RiskMap />
        {credits}
      </AppShell>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-5 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="font-display text-xl font-bold tracking-tight no-underline">
          Sowcast
        </Link>
        <Link href="/signin?next=/dashboard" className="btn btn-primary">
          My farms
        </Link>
      </header>
      <main className="flex flex-col gap-6">
        {intro}
        <ImpactStats />
        <RiskMap />
      </main>
      <footer>{credits}</footer>
    </div>
  );
}

export default function ImpactPage() {
  return (
    <Suspense fallback={<ShellLoading />}>
      <ImpactContent />
    </Suspense>
  );
}
