"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { closeBooks, reopenBooks } from "@/server/actions/period";
import { formatMoney } from "@/lib/money";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbBanner,
  QbFieldset,
  QbPill,
  QbEmpty,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconLedger } from "@/components/qb/icons";

interface BankReadiness {
  name: string;
  glLabel: string;
  balance: number;
  provedThrough: string | null;
  coversClose: boolean;
  hasOpen: boolean;
}

interface CloseRow {
  id: string;
  /** null when this row reopened everything. */
  closedThrough: string | null;
  previousThrough: string | null;
  isReopen: boolean;
  reason: string | null;
  at: string;
  by: string;
}

export function CloseBooksPanel({
  closedThrough,
  closedBy,
  firstOpen,
  suggested,
  entriesInPeriod,
  readiness,
  history,
}: {
  closedThrough: string | null;
  closedBy: string | null;
  firstOpen: string | null;
  suggested: string;
  entriesInPeriod: number;
  readiness: BankReadiness[];
  history: CloseRow[];
}) {
  const router = useRouter();
  const [date, setDate] = React.useState(suggested);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const [reopenOpen, setReopenOpen] = React.useState(false);
  const [reopenDate, setReopenDate] = React.useState("");
  const [reopenReason, setReopenReason] = React.useState("");

  const doClose = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await closeBooks({ closedThrough: date, reason: reason || null });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote(
        "Closed through " +
          res.data.closedThrough +
          ". Nothing can now be posted dated on or before it; the earliest date " +
          "that will post is " +
          res.data.firstOpen +
          ".",
      );
      setReason("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doReopen = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await reopenBooks({
        closedThrough: reopenDate || null,
        reason: reopenReason,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setReopenOpen(false);
      setReopenReason("");
      setNote(
        res.data.closedThrough
          ? "The closing date moved back to " + res.data.closedThrough + "."
          : "Every period is open again. Nothing is refused on date.",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const notProved = readiness.filter((r) => !r.coversClose);

  return (
    <QbWindow
      icon={<IconLedger />}
      title="Close the Books"
      subtitle="— shut a period so nothing can move underneath it"
    >
      <div className="p-3 space-y-3">
        {error ? (
          <QbBanner variant="err" title="Not changed">
            {error}
          </QbBanner>
        ) : null}
        {note ? (
          <QbBanner variant="ok" title="Done">
            {note}
          </QbBanner>
        ) : null}

        <QbBanner variant="ok" title="What a closing date protects">
          Every other control here protects a figure while it is being
          entered. This one protects figures that have already left the
          building. Once a quarter&apos;s sales-tax return is filed and a bank
          statement proved, a back-dated invoice does not just change a report
          — it makes a return that was correct when filed <em>wrong</em>, and a
          reconciliation that was proved <em>unprovable</em>. Neither failure
          announces itself.
          <br />
          <br />
          So nothing may be posted <strong>on or before</strong> the closing
          date — including that date itself, because &ldquo;closed through
          March&rdquo; means the 31st is shut too. The rule is enforced in the
          one routine every posting in the system goes through, so no screen
          can forget to ask.
        </QbBanner>

        <QbFieldset legend="Where the books stand">
          <div className="p-2 space-y-1">
            {closedThrough ? (
              <>
                <div className="flex gap-4">
                  <span className="w-[220px]">Closed through</span>
                  <span className="font-qbMono font-semibold" data-figure="closedThrough">
                    {closedThrough}
                  </span>
                  <QbPill status="CLOSED" />
                </div>
                <div className="flex gap-4">
                  <span className="w-[220px]">Earliest date that will post</span>
                  <span className="font-qbMono">{firstOpen}</span>
                </div>
                {closedBy ? (
                  <div className="flex gap-4 text-[11px] text-qb-inkMuted">
                    <span className="w-[220px]">Last moved by</span>
                    <span>{closedBy}</span>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="flex gap-4">
                <span className="w-[220px]">Closed through</span>
                <span className="text-qb-inkMuted">
                  never — every date is open to posting
                </span>
              </div>
            )}
            <div className="flex gap-4 text-[11px] text-qb-inkMuted">
              <span className="w-[220px]">
                Journal entries dated to {suggested} and not yet closed
              </span>
              <span className="font-qbMono">{entriesInPeriod}</span>
            </div>
          </div>
        </QbFieldset>

        <QbFieldset legend={"Before you close " + suggested}>
          <div className="p-2 space-y-2">
            {notProved.length > 0 ? (
              <QbBanner variant="warn" title="The bank is not proved through this date">
                Closing a month whose bank has not been reconciled locks the
                period <em>before</em> the one control capable of finding a
                missing cheque has been run over it.{" "}
                <strong>This will not stop you</strong> — sometimes a month must
                close before the statement arrives — but it is worth knowing
                which way round you are doing it.{" "}
                <Link href="/dashboard/accounting/reconcile" className="text-qb-blue hover:underline">
                  Reconcile accounts
                </Link>
              </QbBanner>
            ) : (
              <QbBanner variant="ok" title="Every chequebook is proved through this date">
                The statements are reconciled at least as far as {suggested}, so
                closing it shuts a period that has already been checked against
                the bank.
              </QbBanner>
            )}

            <table className="qb-grid">
              <thead>
                <tr>
                  <th>Chequebook</th>
                  <th>GL</th>
                  <th className="text-right">Ledger balance</th>
                  <th>Statement proved through</th>
                  <th>Covers {suggested}?</th>
                </tr>
              </thead>
              <tbody>
                {readiness.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className="font-qbMono">{r.glLabel}</td>
                    <td className="qb-grid-num">{formatMoney(r.balance)}</td>
                    <td className="font-qbMono">
                      {r.provedThrough ?? <span className="text-qb-inkMuted">never</span>}
                      {r.hasOpen ? (
                        <span className="text-qb-inkMuted text-[11px]"> · one in progress</span>
                      ) : null}
                    </td>
                    <td>
                      {r.coversClose ? (
                        "yes"
                      ) : (
                        <span className="text-qb-red">not yet</span>
                      )}
                    </td>
                  </tr>
                ))}
                {readiness.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <QbEmpty>No active bank accounts.</QbEmpty>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </QbFieldset>

        <QbFieldset legend="Close a period">
          <div className="p-2 space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <QbField label="Close through" labelWidth={160}>
                <QbInput
                  id="close-date"
                  type="date"
                  aria-label="Close through date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-[160px]"
                />
              </QbField>
              <QbField label="Note (optional)" labelWidth={160}>
                <QbInput
                  id="close-reason"
                  aria-label="Closing note"
                  placeholder="March closed, return filed"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-[300px]"
                />
              </QbField>
              <QbButton variant="primary" disabled={busy} onClick={doClose}>
                {busy ? "Working…" : "Close the books"}
              </QbButton>
              {closedThrough ? (
                <QbButton disabled={busy} onClick={() => setReopenOpen(true)}>
                  Reopen a period…
                </QbButton>
              ) : null}
            </div>
            {date !== suggested ? (
              <QbBanner variant="warn" title="The readiness panel above is for a different date">
                It describes {suggested}, not {date || "the date you have typed"}
                . The bank figures shown there do not refresh when this field
                changes — reload the screen if you need them for{" "}
                {date || "that date"}.
              </QbBanner>
            ) : null}
            <div className="text-[11px] text-qb-inkMuted">
              A date in the future is refused: it would shut periods nobody has
              worked yet and stop every invoice until it passed. Moving the date
              backwards is refused here too — that is reopening, and it needs a
              reason.
            </div>
          </div>
        </QbFieldset>

        <QbFieldset legend="History">
          <table className="qb-grid">
            <thead>
              <tr>
                <th>When</th>
                <th>By</th>
                <th>What</th>
                <th>Closed through</th>
                <th>Was</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="font-qbMono whitespace-nowrap">{h.at}</td>
                  <td>{h.by}</td>
                  <td>
                    <QbPill status={h.isReopen ? "REOPENED" : "CLOSED"} />
                  </td>
                  <td className="font-qbMono">
                    {h.closedThrough ?? (
                      <span className="text-qb-inkMuted">none — all open</span>
                    )}
                  </td>
                  <td className="font-qbMono text-qb-inkMuted">
                    {h.previousThrough ?? "—"}
                  </td>
                  <td>{h.reason ?? "—"}</td>
                </tr>
              ))}
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <QbEmpty>
                      The books have never been closed. Every date is open to
                      posting.
                    </QbEmpty>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </QbFieldset>
      </div>

      <QbModal
        open={reopenOpen}
        title="Reopen a closed period"
        onClose={() => setReopenOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setReopenOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || reopenReason.trim().length < 10}
              onClick={doReopen}
            >
              Reopen it
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="warn" title="This is logged as sensitive">
            A sales-tax return already filed and a bank reconciliation already
            proved both rest on the period staying shut. Whoever has to work out
            later why a quarter&apos;s figures moved needs to find this in the
            compliance register, with a name and a reason against it.
          </QbBanner>
          <QbField label="New closing date" labelWidth={180}>
            <QbInput
              type="date"
              aria-label="New closing date"
              value={reopenDate}
              onChange={(e) => setReopenDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <div className="text-[11px] text-qb-inkMuted">
            Leave it blank to reopen <strong>everything</strong>. It must be
            earlier than the current closing date of {closedThrough} —
            otherwise it would not reopen anything, and Close is the right
            action.
          </div>
          <QbField label="Reason" labelWidth={180}>
            <QbInput
              aria-label="Reopen reason"
              placeholder="Vendor bill for March arrived in May; CPA agreed to restate"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              className="w-[380px]"
            />
          </QbField>
        </div>
      </QbModal>
    </QbWindow>
  );
}
