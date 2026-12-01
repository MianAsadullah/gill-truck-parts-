"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { reverseManualEntry } from "@/server/actions/journal";
import { QbButton, QbField, QbInput, QbBanner } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";

/**
 * Reversing a manual entry.
 *
 * Deliberately not an Edit button and not a Delete button. The ledger is
 * append-only, so the original stays exactly as posted and a mirror entry
 * undoes it — leaving the books saying what was done and what was then
 * undone, which is the only version an auditor can check.
 *
 * The reversal carries its own date because the original's month may have
 * closed since. `postJournalEntry` refuses a closed date anyway, so the
 * field is there to let the accountant choose an open one rather than to
 * work around anything.
 */
export function ReverseEntryPanel({
  entryId,
  entryNo,
  today,
}: {
  entryId: string;
  entryNo: string;
  today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [date, setDate] = React.useState(today);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await reverseManualEntry({
        entryId,
        entryDate: date,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setDone(
        "Posted " + res.data.entryNo + ", which reverses " + res.data.reversesNo + ".",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {error ? (
        <QbBanner variant="err" title="Not reversed">
          <span data-refusal="reverse">{error}</span>
        </QbBanner>
      ) : null}
      {done ? (
        <QbBanner variant="ok" title="Reversed">
          {done}
        </QbBanner>
      ) : null}

      <QbButton id="je-reverse" onClick={() => setOpen(true)} disabled={busy}>
        Reverse this entry…
      </QbButton>

      <QbModal
        open={open}
        title={"Reverse " + entryNo}
        onClose={() => setOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setOpen(false)}>Cancel</QbButton>
            <QbButton
              id="je-reverse-confirm"
              variant="primary"
              disabled={busy || reason.trim().length < 5 || !date}
              onClick={go}
            >
              Post the reversal
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="warn" title="The original is not changed">
            {entryNo} stays in the ledger exactly as it was posted. A second
            entry mirrors it, so the books show both the entry and its
            undoing. There is no edit and no delete here, because a set of
            books that can be rewritten is not evidence of anything.
          </QbBanner>
          <QbField label="Date of reversal" labelWidth={160}>
            <QbInput
              id="je-reverse-date"
              type="date"
              aria-label="Reversal date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <QbField label="Reason" labelWidth={160}>
            <QbInput
              id="je-reverse-reason"
              aria-label="Reversal reason"
              placeholder="Depreciation posted twice for November"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-[380px]"
            />
          </QbField>
          <div className="text-[11px] text-qb-inkMuted">
            If the original&apos;s month has since closed, pick a date in an
            open period — a reversal is a posting like any other and will be
            refused on a closed date.
          </div>
        </div>
      </QbModal>
    </>
  );
}
