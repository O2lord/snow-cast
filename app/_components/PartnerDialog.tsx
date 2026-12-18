"use client";

import { useState, type ReactNode } from "react";
import { Modal } from "./Modal";
import { PartnerForm } from "./PartnerForm";

/**
 * A button that opens the "Partner with us" form in a popup. Use it wherever the page says "Partner with us".
 * The form is only mounted while the popup is open, so it starts empty each time.
 */
export function PartnerButton({
  contactEmail,
  className = "btn",
  children,
}: {
  contactEmail: string | null;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {children}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Partner with us">
        <div className="relative flex flex-col gap-4">
          <p className="m-0 text-muted">
            If you work with farmers, fund this kind of work, or study it, tell us what you have in mind. We read every message.
            {contactEmail && (
              <>
                {" "}
                Or write to{" "}
                <a href={`mailto:${contactEmail}`} className="font-medium text-rain underline underline-offset-2">
                  {contactEmail}
                </a>
                .
              </>
            )}
          </p>
          <PartnerForm contactEmail={contactEmail} />
        </div>
      </Modal>
    </>
  );
}
