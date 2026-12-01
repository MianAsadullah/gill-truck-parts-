"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { QbButton, QbInput, QbBanner, QbField } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconPrinter, IconClose, IconTrash } from "@/components/qb/icons";
import { printCheque, voidCheque, deleteChequeDraft } from "@/server/actions/cheques";

/**
 * Toolbar for one cheque.
 *
 * A draft may be posted or deleted outright; once posted the only way back
 * is a void, which reverses the posting and burns the number. Deleting a
 * posted cheque is never offered, because a chequebook with a hole in it and
 * no record of why is exactly what an auditor looks for.
 */
export function ChequeActions({
  chequeId,
  chequeNumber,
  status,
  canPrint,
  canVoid,
  canDelete,
}: {
  chequeId: string;
  chequeNumber: number;
  status: string;
  canPrint: boolean;
  canVoid: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");

  const openPrintable = () =>
    window.open("/dashboard/cheques/" + chequeId + "/print", "_blank");

  const post = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await printCheque(chequeId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
      openPrintable();
    } finally {
      setBusy(false);
    }
  };

  const doVoid = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await voidCheque({ chequeId, reason });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVoidOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (
      !window.confirm(
        "Delete draft cheque #" + chequeNumber + "? Nothing has been posted, so this is safe.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await deleteChequeDraft(chequeId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push("/dashboard/cheques");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {status === "DRAFT" && canPrint ? (
          <QbButton size="sm" variant="onTitle" disabled={busy} onClick={post}>
            <IconPrinter /> {busy ? "Posting…" : "Print & Post"}
          </QbButton>
        ) : null}

        {status === "PRINTED" ? (
          <QbButton size="sm" variant="onTitle" onClick={openPrintable}>
            <IconPrinter /> Reprint
          </QbButton>
        ) : null}

        {status === "DRAFT" && canDelete ? (
          <QbButton size="sm" variant="onTitle" disabled={busy} onClick={doDelete}>
            <IconTrash /> Delete draft
          </QbButton>
        ) : null}

        {status !== "VOID" && canVoid ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setVoidOpen(true)}>
            <IconClose /> Void
          </QbButton>
        ) : null}
      </div>

      <QbModal
        open={error !== null}
        title="That did not go through"
        onClose={() => setError(null)}
        width={620}
        footer={<QbButton variant="primary" onClick={() => setError(null)}>Close</QbButton>}
      >
        <QbBanner variant="err" title="Nothing was posted">
          {error}
        </QbBanner>
      </QbModal>

      <QbModal
        open={voidOpen}
        title={"Void cheque #" + chequeNumber}
        onClose={() => setVoidOpen(false)}
        width={580}
        footer={
          <>
            <QbButton onClick={() => setVoidOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || reason.trim().length < 4}
              onClick={doVoid}
            >
              {busy ? "Voiding…" : "Void this cheque"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="This reverses the posting">
          Anything this cheque paid goes back to outstanding, the bank account
          is credited back, and cheque #{chequeNumber} is never reissued.
        </QbBanner>
        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Misprint, wrong payee, stale-dated…"
              className="max-w-[380px]"
              autoFocus
            />
          </QbField>
        </div>
        <p className="text-qb-xs text-qb-inkMuted mt-2">
          The reason is written to the audit trail against your name.
        </p>
      </QbModal>
    </>
  );
}
