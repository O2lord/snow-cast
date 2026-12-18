import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { signInUrl } from "@/lib/auth/redirect";
import { MAX_FARMS_PER_USER } from "@/lib/farmers";
import { loadFarmViews } from "@/lib/farmer-api";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { listTokens, MAX_ACTIVE_TOKENS } from "@/lib/mcp-tokens";
import { AppShell, ShellLoading, signInError } from "@/app/_components/AppShell";
import { AddEmailDialog } from "@/app/_components/AddEmailDialog";
import { ArrowRightIcon, PlugIcon, SignOutIcon, SproutIcon } from "@/app/_components/icons";
import { card, errorNotice, panel } from "@/app/_components/ui";

export const metadata = { title: "Profile | Sowcast" };

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function ProfilePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <ProfileContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ProfileContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const user = await getCurrentUser();

  if (!user) redirect(signInUrl("/profile", params.error));

  // Counts are nice to have; the page still works if either lookup fails.
  const deps = mcpDepsFromEnv();
  const [farms, tokens] = await Promise.all([
    loadFarmViews(deps.store, user.ownerId).catch(() => null),
    listTokens(deps.tokens, user.ownerId).catch(() => null),
  ]);
  const initial = (user.username.trim()[0] ?? "?").toUpperCase();

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      <h1 className="m-0 font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">Profile</h1>

      {signInError(params.error) && (
        <p className={errorNotice} role="alert">
          {signInError(params.error)}
        </p>
      )}

      <section className={`${panel} sm:flex-row sm:items-center`} aria-label="Account">
        <span
          className="grid size-16 shrink-0 place-items-center rounded-full bg-deep font-display text-2xl font-bold text-white"
          aria-hidden="true"
        >
          {initial}
        </span>
        <div className="flex min-w-0 flex-col">
          <p className="m-0 truncate font-display text-2xl font-bold">{user.username}</p>
          <p className="m-0 text-sm text-muted">{user.email ?? "No email added yet"}</p>
        </div>
      </section>

      <section className={`${panel} items-start`} aria-labelledby="methods-heading">
        <div>
          <h2 id="methods-heading" className="m-0 text-xl font-bold">
            How you sign in
          </h2>
          <p className="m-0 mt-1 text-sm text-muted">
            Use either one. Connect both and your farms are the same on the website, in Discord, in Claude and in ChatGPT.
          </p>
        </div>

        <div className="flex w-full flex-col gap-1">
          <p className="m-0 font-semibold">Discord</p>
          {user.discordConnected ? (
            <p className="m-0 text-sm text-muted">Connected. The Sowcast bot and this website share your farms.</p>
          ) : (
            <>
              <p className="m-0 text-sm text-muted">
                Not connected. Connect it to use the Sowcast bot with the farms you have here. If that Discord account already has farms
                from the bot, they are added to this account.
              </p>
              <a href="/api/auth/discord?next=/profile" className="btn btn-primary mt-2 min-h-11 self-start">
                Connect Discord
              </a>
            </>
          )}
        </div>

        <div className="flex w-full flex-col gap-1">
          <p className="m-0 font-semibold">Email</p>
          {user.email ? (
            <p className="m-0 text-sm text-muted">{user.email} can be used to sign in with a code.</p>
          ) : (
            <>
              <p className="m-0 text-sm text-muted">Add an email so you can sign in without Discord.</p>
              <AddEmailDialog next="/profile" />
            </>
          )}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Your Sowcast">
        <Link href="/farms" className={`${card} flex-col`}>
          <span className="flex items-center justify-between">
            <span className="grid size-10 place-items-center rounded-full bg-rain-soft text-rain">
              <SproutIcon size={20} />
            </span>
            <span className="text-muted">
              <ArrowRightIcon />
            </span>
          </span>
          <span className="flex flex-col">
            <span className="font-semibold">Farms</span>
            <span className="text-sm text-muted">
              {farms === null ? "Manage your farms" : `${farms.length} of ${MAX_FARMS_PER_USER} farms`}
            </span>
          </span>
        </Link>
        <Link href="/connect" className={`${card} flex-col`}>
          <span className="flex items-center justify-between">
            <span className="grid size-10 place-items-center rounded-full bg-rain-soft text-rain">
              <PlugIcon size={20} />
            </span>
            <span className="text-muted">
              <ArrowRightIcon />
            </span>
          </span>
          <span className="flex flex-col">
            <span className="font-semibold">Claude and ChatGPT</span>
            <span className="text-sm text-muted">
              {tokens === null
                ? "Connect Sowcast to your AI"
                : tokens.length === 0
                  ? "Not connected yet"
                  : `${tokens.length} of ${MAX_ACTIVE_TOKENS} connections`}
            </span>
          </span>
        </Link>
      </section>

      <section className={`${panel} items-start`} aria-labelledby="signout-heading">
        <div>
          <h2 id="signout-heading" className="m-0 text-xl font-bold">
            Sign out
          </h2>
          <p className="m-0 mt-1 text-sm text-muted">
            Signs you out of this browser. Your farms stay saved, and Discord, Claude and ChatGPT keep working.
          </p>
        </div>
        <form action="/api/auth/logout?next=/dashboard" method="post">
          <button type="submit" className="btn min-h-11">
            <SignOutIcon size={18} />
            Sign out
          </button>
        </form>
      </section>
    </AppShell>
  );
}
