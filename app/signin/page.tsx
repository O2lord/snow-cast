import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppShell, ShellLoading, signInError } from "@/app/_components/AppShell";
import { errorNotice } from "@/app/_components/ui";
import { getCurrentUser } from "@/lib/auth/current-user";
import { safeNext } from "@/lib/auth/redirect";
import { SignInOptions } from "./SignInOptions";

export const metadata = { title: "Sign in | Sowcast" };

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function SignInPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <SignInContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SignInContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  // Only allow-listed pages are ever used, so ?next= cannot become an open redirect.
  const next = safeNext(typeof params.next === "string" ? params.next : undefined);
  const user = await getCurrentUser();
  if (user) redirect(next);

  const error = signInError(params.error);

  return (
    <AppShell username={null}>
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 pt-4 sm:pt-10">
        <header className="flex flex-col gap-2 text-center">
          <h1 className="m-0 font-display text-4xl font-bold leading-tight">Welcome to Sowcast</h1>
          <p className="m-0 text-muted">Sign in or create an account. Choose how you want to continue.</p>
        </header>

        {error && (
          <p className={errorNotice} role="alert">
            {error}
          </p>
        )}

        <SignInOptions next={next} />

        <p className="m-0 text-center text-xs text-muted">
          You can connect Discord or add an email later from your profile, and your farms stay together.
        </p>
      </div>
    </AppShell>
  );
}
