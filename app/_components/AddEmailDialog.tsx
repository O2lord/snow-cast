"use client";

import { useState } from "react";
import { EmailCodeForm } from "./EmailCodeForm";
import { Modal } from "./Modal";
import { btnPrimary } from "./ui";

/**
 * "Add email" button on the profile. It opens a popup with the email field, then the 6-digit code. When the code
 * is right the page reloads with the email on the account. The Modal only mounts its children while open, so the
 * form always starts again from the email step.
 */
export function AddEmailDialog({ next }: { next: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={`${btnPrimary} mt-2 self-start`} onClick={() => setOpen(true)}>
        Add email
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Add your email">
        <p className="m-0 -mt-3 text-sm text-muted">So you can sign in with a code, without Discord.</p>
        <EmailCodeForm purpose="add" next={next} />
      </Modal>
    </>
  );
}
