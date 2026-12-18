"use client";

import { useState } from "react";
import type { AfterAuthPath } from "@/lib/auth/redirect";
import { EmailCodeForm } from "@/app/_components/EmailCodeForm";

/**
 * The two ways in. Discord is a link out to Discord. Email opens right here on the same page: the address
 * field, then the 6-digit code, with no navigation in between.
 */
export function SignInOptions({ next }: { next: AfterAuthPath }) {
  const [emailOpen, setEmailOpen] = useState(false);

  return (
    <div className="panel flex flex-col gap-3 p-5 sm:p-6">
      <a href={`/api/auth/discord?next=${next}`} className="btn btn-primary min-h-12 w-full justify-center text-base">
        Continue with Discord
      </a>
      <p className="m-0 text-center text-xs text-muted">
        Use the account you have with the Sowcast bot. Sowcast only reads your Discord name and ID, and never posts for you.
      </p>

      <div className="my-1 flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>

      {emailOpen ? (
        <div className="flex flex-col gap-3">
          <EmailCodeForm purpose="signin" next={next} />
          <button type="button" className="btn min-h-11 w-full justify-center" onClick={() => setEmailOpen(false)}>
            Back
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="btn min-h-12 w-full justify-center text-base" onClick={() => setEmailOpen(true)}>
            Continue with email
          </button>
          <p className="m-0 text-center text-xs text-muted">No password. We email you a 6-digit code, and a new account is created the first time.</p>
        </>
      )}
    </div>
  );
}
