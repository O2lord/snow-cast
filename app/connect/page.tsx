import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell, ShellLoading, signInError } from "@/app/_components/AppShell";
import { errorNotice } from "@/app/_components/ui";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getMcpPublicUrl } from "@/lib/auth/env";
import { signInUrl } from "@/lib/auth/redirect";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { listTokens, MAX_ACTIVE_TOKENS, type TokenView } from "@/lib/mcp-tokens";
import { ConnectView } from "./ConnectView";

export const metadata = { title: "Connect AI | Sowcast" };

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function ConnectPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <ConnectContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ConnectContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const errorText = signInError(params.error);
  const user = await getCurrentUser();

  if (!user) redirect(signInUrl("/connect", params.error));

  let tokens: TokenView[] | null = null;
  let loadError: string | null = null;
  try {
    tokens = await listTokens(mcpDepsFromEnv().tokens, user.ownerId);
  } catch (e) {
    console.error("[connect] could not list tokens:", e instanceof Error ? e.message : "unknown error");
    loadError = "Could not load your tokens right now. Please reload the page.";
  }

  return (
    <AppShell username={user.username} isAdmin={user.isAdmin}>
      <div className="flex max-w-2xl flex-col gap-6">
        <header className="flex flex-col gap-3">
          <h1 className="m-0 font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl">Connect AI</h1>
          <p className="m-0 max-w-xl text-muted">
            A token links Claude or ChatGPT to your Sowcast farms. Register your farm on the Farms page, with <span className="cmd">/register</span>{" "}
            in Discord, or ask Claude to do it after you connect.
          </p>
        </header>
        {errorText && (
          <p className={errorNotice} role="alert">
            {errorText}
          </p>
        )}
        <ConnectView initial={tokens} loadError={loadError} maxTokens={MAX_ACTIVE_TOKENS} serverUrl={getMcpPublicUrl()} />
      </div>
    </AppShell>
  );
}
