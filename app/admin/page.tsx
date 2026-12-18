import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminCoverage } from "../_components/AdminCoverage";
import { AppShell, ShellLoading } from "../_components/AppShell";
import { getCurrentUser } from "@/lib/auth/current-user";
import { countByLga, listFarmPoints } from "@/lib/density";

export const metadata: Metadata = { title: "Admin | Sowcast", robots: { index: false, follow: false } };

// Who may see this page: ADMIN_OWNER_IDS (see isAdminOwner in lib/auth/current-user.ts). Unset means nobody.
// Everyone else gets "not found". Admins get the same app frame (app bar and sidebar) as the other signed-in pages.
async function AdminContent() {
  const user = await getCurrentUser();
  if (!user || !user.isAdmin) notFound();

  const counts = (await countByLga()).sort((a, b) => b.people - a.people || a.lga.name.localeCompare(b.lga.name));
  const points = counts.length === 0 ? [] : await listFarmPoints();

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      <h1 className="m-0 font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">Coverage by LGA</h1>
      <p className="m-0 text-muted">Private: farm positions are personal data. In the table, each farm is counted in the LGA with the nearest centre.</p>
      {counts.length === 0 ? (
        <p className="panel m-0 p-4">No farms registered yet.</p>
      ) : (
        <AdminCoverage counts={counts} points={points} />
      )}
    </AppShell>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<ShellLoading />}>
      <AdminContent />
    </Suspense>
  );
}
