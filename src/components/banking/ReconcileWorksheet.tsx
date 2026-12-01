"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  setLineCleared,
  clearLinesUpTo,
  recordStatementAdjustment,
  completeReconciliation,
  amendStatement,
  reopenReconciliation,
  discardReconciliation,
} from "@/server/actions/reconciliation";
import { formatMoney, parseMoneyInput } from "@/lib/money";
import { reconcileTotals, differenceHint, ledgerBalance } from "@/lib/reconcile-math";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbSelect,
  QbCheckbox,
  QbBanner,
  QbFieldset,
  QbPill,
  QbEmpty,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconBank, IconArrowLeft } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

interface WorksheetLine {
  journalLineId: string;
  date: string;
  entryNo: string;
  source: string;
  document: string | null;
  memo: string;
  debit: number;
  credit: number;
  cleared: boolean;
  clearedDate: string | null;
}

interface RecHeader {
  id: string;
  statementDate: string;
  statementBalance: number;
  openingBalance: number;
  clearedAmount: number;
  status: string;
  notes: string | null;
  completedAt: string | null;
  completedBy: string | null;
  startedBy: string;
  bankName: string;
  institution: string | null;
  glLabel: string;
  ledgerBalance: number;
}

/**
 * The worksheet.
 *
 * Two columns, because that is how a statement reads and how a
 * bookkeeper's eye works: money in on the left, money out on the right.
 * The footer carries the only figure that decides anything — the
 * difference — and the Finish button is disabled until it is zero. That
 * disabled button is the whole control: a reconciliation that can be
 * filed out of balance is a drawer the difference gets put in.
 *
 * Ticks are saved as they are made rather than batched, so closing the
 * laptop mid-month loses nothing.
 */
export function ReconcileWorksheet({
  rec,
  lines: initialLines,
}: {
  rec: RecHeader;
  lines: WorksheetLine[];
}) {
  const router = useRouter();
  const [lines, setLines] = React.useState(initialLines);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const [adjOpen, setAdjOpen] = React.useState(false);
  const [adjKind, setAdjKind] = React.useState<"FEE" | "INTEREST">("FEE");
  const [adjAmount, setAdjAmount] = React.useState("");
  const [adjDate, setAdjDate] = React.useState(rec.statementDate);
  const [adjMemo, setAdjMemo] = React.useState("");

  const [reopenOpen, setReopenOpen] = React.useState(false);
  const [reopenReason, setReopenReason] = React.useState("");
  const [discardOpen, setDiscardOpen] = React.useState(false);
  const [amendOpen, setAmendOpen] = React.useState(false);
  const [amendDate, setAmendDate] = React.useState(rec.statementDate);
  const [amendBalance, setAmendBalance] = React.useState(
    rec.statementBalance.toFixed(2),
  );
  const [finishNotes, setFinishNotes] = React.useState(rec.notes ?? "");

  React.useEffect(() => setLines(initialLines), [initialLines]);

  const locked = rec.status === "COMPLETED";

  const totals = reconcileTotals(rec.openingBalance, lines, rec.statementBalance);
  const hint = differenceHint(totals.difference);
  const perLedger = ledgerBalance(rec.openingBalance, lines);

  const deposits = lines.filter((l) => l.debit !== 0);
  const payments = lines.filter((l) => l.credit !== 0);

  const toggle = async (line: WorksheetLine, next: boolean) => {
    if (locked) return;
    // Optimistic: the tick should feel instant on a 300-line month.
    setLines((prev) =>
      prev.map((l) => (l.journalLineId === line.journalLineId ? { ...l, cleared: next } : l)),
    );
    setError(null);
    const res = await setLineCleared({
      reconciliationId: rec.id,
      journalLineId: line.journalLineId,
      cleared: next,
      clearedDate: null,
    });
    if (!res.ok) {
      // Put it back: the server refused, so the screen must not pretend.
      setLines((prev) =>
        prev.map((l) =>
          l.journalLineId === line.journalLineId ? { ...l, cleared: !next } : l,
        ),
      );
      setError(res.error);
    }
  };

  const tickUpTo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await clearLinesUpTo(rec.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote(
        "Ticked " +
          res.data.ticked +
          " line(s) dated on or before " +
          rec.statementDate +
          ". Untick anything the bank did not actually show.",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const addAdjustment = async () => {
    setBusy(true);
    setError(null);
    try {
      const amount = parseMoneyInput(adjAmount);
      if (amount === null || amount <= 0) {
        setError("Enter the amount as shown on the statement.");
        return;
      }
      const res = await recordStatementAdjustment({
        reconciliationId: rec.id,
        kind: adjKind,
        amount,
        date: adjDate,
        memo: adjMemo,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote(
        (adjKind === "FEE" ? "Bank charge" : "Interest") +
          " recorded as " +
          res.data.entryNo +
          " and ticked — it came off the statement, so it has cleared.",
      );
      setAdjOpen(false);
      setAdjAmount("");
      setAdjMemo("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await completeReconciliation({
        reconciliationId: rec.id,
        notes: finishNotes || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote(
        "Reconciled. " +
          rec.bankName +
          " is proved to " +
          rec.statementDate +
          " at " +
          formatMoney(res.data.clearedBalance) +
          ".",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doAmend = async () => {
    setBusy(true);
    setError(null);
    try {
      const parsedBalance = parseMoneyInput(amendBalance);
      if (parsedBalance === null) {
        setError("Enter the closing balance shown on the statement.");
        return;
      }
      const res = await amendStatement({
        reconciliationId: rec.id,
        statementDate: amendDate,
        statementBalance: parsedBalance,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setAmendOpen(false);
      setNote(
        "Statement corrected to " +
          formatMoney(res.data.statementBalance) +
          ". The ticks are untouched.",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doReopen = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await reopenReconciliation({
        reconciliationId: rec.id,
        reason: reopenReason,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setReopenOpen(false);
      setReopenReason("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doDiscard = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await discardReconciliation({ reconciliationId: rec.id });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push("/dashboard/accounting/reconcile");
    } finally {
      setBusy(false);
    }
  };

  const column = (
    title: string,
    rows: WorksheetLine[],
    moneyOf: (l: WorksheetLine) => number,
    clearedTotal: number,
    clearedCount: number,
  ) => (
    <QbFieldset className="min-w-0 flex-1">
      <div className="qb-fieldset-legend pb-2 flex items-center justify-between">
        <span>{title}</span>
        <span className="font-qbMono">
          {clearedCount} ticked · {formatMoney(clearedTotal)}
        </span>
      </div>
      <table className="qb-grid">
        <thead>
          <tr>
            <th className="w-[34px]" aria-label="Cleared" />
            <th className="text-left">Date</th>
            <th className="text-left">Reference</th>
            <th className="text-left">Memo</th>
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr
              key={l.journalLineId}
              className={cn(l.cleared && "qb-row-selected")}
            >
              <td className="text-center">
                <QbCheckbox
                  checked={l.cleared}
                  disabled={locked}
                  aria-label={
                    "Cleared: " +
                    (l.document ?? l.entryNo) +
                    " " +
                    moneyOf(l).toFixed(2)
                  }
                  onChange={(e) => toggle(l, e.target.checked)}
                />
              </td>
              <td className="font-qbMono whitespace-nowrap">{l.date}</td>
              <td className="whitespace-nowrap">
                <div>{l.document ?? l.entryNo}</div>
                {l.document ? (
                  <div className="text-qb-inkMuted text-[11px]">{l.entryNo}</div>
                ) : null}
              </td>
              <td className="truncate max-w-[260px]" title={l.memo}>
                {l.memo}
              </td>
              <td className="qb-grid-num">{formatMoney(moneyOf(l))}</td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5}>
                <QbEmpty>Nothing outstanding on this side.</QbEmpty>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </QbFieldset>
  );

  return (
    <QbWindow
      icon={<IconBank />}
      title={"Reconcile — " + rec.bankName}
      subtitle={"— statement to " + rec.statementDate}
      
    >
      <div className="p-3 space-y-3">
        <div className="flex items-center gap-2">
          <Link href="/dashboard/accounting/reconcile" className="text-qb-blue hover:underline inline-flex items-center gap-1">
            <IconArrowLeft /> All accounts
          </Link>
          <QbPill status={locked ? "RECONCILED" : "IN PROGRESS"} />
          <span className="text-qb-inkMuted text-[11px]">
            {rec.glLabel}
            {rec.institution ? " · " + rec.institution : ""} · started by{" "}
            {rec.startedBy}
            {locked && rec.completedBy
              ? " · proved by " + rec.completedBy + " on " + rec.completedAt
              : ""}
          </span>
        </div>

        {error ? (
          <QbBanner variant="err" title="Not done">
            {error}
          </QbBanner>
        ) : null}
        {note ? (
          <QbBanner variant="ok" title="Done">
            {note}
          </QbBanner>
        ) : null}

        {locked ? (
          <QbBanner variant="ok" title="Proved and locked">
            This reconciliation is filed. The lines ticked here are now part of
            the opening balance of the next one, and a cheque or deposit that
            cleared on it <strong>can no longer be voided</strong> — the bank has
            moved the money. Reopening is possible but logged.
          </QbBanner>
        ) : (
          <QbBanner variant="ok" title="How to read this">
            Tick what the bank actually shows. A line still unticked at the end is
            simply <em>outstanding</em> — written but not yet cleared — and
            carries forward. A void cheque and its reversal net to zero, so
            ticking both takes the pair off this list without moving the
            difference.
          </QbBanner>
        )}

        <div className="flex flex-wrap items-start gap-3">
          {column(
            "Deposits and other amounts received",
            deposits,
            (l) => l.debit,
            totals.clearedDeposits,
            totals.clearedDepositCount,
          )}
          {column(
            "Cheques and payments",
            payments,
            (l) => l.credit,
            totals.clearedPayments,
            totals.clearedPaymentCount,
          )}
        </div>

        <QbFieldset legend="Where it stands">
          <div className="p-2 grid gap-x-8 gap-y-1 sm:grid-cols-2">
            <div className="space-y-1">
              <Row label="Opening balance (last proved)" value={rec.openingBalance} />
              <Row label={"Deposits cleared (" + totals.clearedDepositCount + ")"} value={totals.clearedDeposits} />
              <Row
                label={"Payments cleared (" + totals.clearedPaymentCount + ")"}
                value={-totals.clearedPayments}
              />
              <div className="border-t border-qb-line pt-1">
                <Row label="Cleared balance" value={totals.clearedBalance} strong />
              </div>
              <Row label="Statement balance" value={rec.statementBalance} />
              <div className="border-t-2 border-qb-line pt-1">
                <Row
                  label="Difference"
                  value={totals.difference}
                  strong
                  danger={!totals.isBalanced}
                />
              </div>
            </div>

            <div className="space-y-1 text-[11px] text-qb-inkMuted">
              <div className="flex justify-between gap-4">
                <span>Still outstanding — deposits not yet shown</span>
                <span className="font-qbMono">
                  {formatMoney(totals.unclearedDeposits)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span>Still outstanding — cheques not yet paid</span>
                <span className="font-qbMono">
                  {formatMoney(totals.unclearedPayments)}
                </span>
              </div>
              <div className="flex justify-between gap-4 border-t border-qb-line pt-1">
                <span>Per the ledger, cleared or not</span>
                <span className="font-qbMono">{formatMoney(perLedger)}</span>
              </div>
              {hint ? (
                <div className="pt-2 text-qb-text">{hint}</div>
              ) : (
                <div className="pt-2 text-qb-text">
                  In balance. The statement and the ledger agree on everything the
                  bank has shown.
                </div>
              )}
            </div>
          </div>
        </QbFieldset>

        {!locked ? (
          <div className="flex flex-wrap items-center gap-2">
            <QbButton
              variant="primary"
              disabled={busy || !totals.isBalanced}
              onClick={finish}
              title={
                totals.isBalanced
                  ? "File this reconciliation"
                  : "Out by " +
                    totals.difference.toFixed(2) +
                    " — a reconciliation cannot be filed out of balance"
              }
            >
              {busy ? "Working…" : "Finish reconciling"}
            </QbButton>
            <QbButton disabled={busy} onClick={tickUpTo}>
              Tick everything to {rec.statementDate}
            </QbButton>
            <QbButton disabled={busy} onClick={() => setAdjOpen(true)}>
              Charge or interest from the statement…
            </QbButton>
            <QbButton disabled={busy} onClick={() => setAmendOpen(true)}>
              Correct the statement figure…
            </QbButton>
            <QbButton disabled={busy} onClick={() => setDiscardOpen(true)}>
              Discard
            </QbButton>
            <QbInput
              aria-label="Reconciliation notes"
              placeholder="Notes (optional)"
              value={finishNotes}
              onChange={(e) => setFinishNotes(e.target.value)}
              className="w-[260px]"
            />
            {!totals.isBalanced ? (
              <span className="text-[11px] text-qb-red">
                Finish is disabled until the difference is 0.00.
              </span>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <QbButton disabled={busy} onClick={() => setReopenOpen(true)}>
              Reopen…
            </QbButton>
            {rec.notes ? (
              <span className="text-[11px] text-qb-inkMuted">Notes: {rec.notes}</span>
            ) : null}
          </div>
        )}
      </div>

      <QbModal
        open={adjOpen}
        title="Charge or interest from the statement"
        onClose={() => setAdjOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setAdjOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={addAdjustment}>
              Record it
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="ok" title="The only thing this screen posts">
            A fee or interest line is a real transaction the shop had not yet
            recorded, so it posts a journal entry and is ticked immediately. It
            takes a <em>kind</em>, not an account — so it cannot be used to post
            an unexplained difference somewhere convenient.
          </QbBanner>
          <QbField label="Kind" labelWidth={144}>
            <QbSelect
              aria-label="Adjustment kind"
              value={adjKind}
              onChange={(e) => setAdjKind(e.target.value as "FEE" | "INTEREST")}
              className="w-[260px]"
            >
              <option value="FEE">Bank charge — DR 6900 Bank &amp; Merchant Fees</option>
              <option value="INTEREST">Interest earned — CR 4950 Interest Income</option>
            </QbSelect>
          </QbField>
          <QbField label="Amount" labelWidth={144}>
            <QbInput
              aria-label="Adjustment amount"
              inputMode="decimal"
              placeholder="0.00"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              className="w-[140px] text-right font-qbMono"
            />
          </QbField>
          <QbField label="Date on the statement" labelWidth={200}>
            <QbInput
              aria-label="Adjustment date"
              type="date"
              value={adjDate}
              onChange={(e) => setAdjDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <QbField label="What it was" labelWidth={144}>
            <QbInput
              aria-label="Adjustment memo"
              placeholder="Monthly account fee"
              value={adjMemo}
              onChange={(e) => setAdjMemo(e.target.value)}
              className="w-[300px]"
            />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={amendOpen}
        title="Correct the statement"
        onClose={() => setAmendOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setAmendOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={doAmend}>
              Save
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="ok" title="The ticks are kept">
            Only the date and closing balance change. Everything already ticked
            stays ticked — a mistyped closing balance should not cost three
            hundred lines of work.
          </QbBanner>
          <QbField label="Statement closing date" labelWidth={200}>
            <QbInput
              aria-label="Amended statement date"
              type="date"
              value={amendDate}
              onChange={(e) => setAmendDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <QbField label="Closing balance" labelWidth={200}>
            <QbInput
              aria-label="Amended statement balance"
              inputMode="decimal"
              value={amendBalance}
              onChange={(e) => setAmendBalance(e.target.value)}
              className="w-[150px] text-right font-qbMono"
            />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={reopenOpen}
        title="Reopen this reconciliation"
        onClose={() => setReopenOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setReopenOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || reopenReason.trim().length < 5}
              onClick={doReopen}
            >
              Reopen it
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="warn" title="This is logged as sensitive">
            Unpicking a proved reconciliation is the move someone makes to hide a
            cheque, so it appears in the compliance register with your name
            against it. Only the most recent reconciliation on an account can be
            reopened — every later one opens where this one closed.
          </QbBanner>
          <QbField label="Reason" labelWidth={144}>
            <QbInput
              aria-label="Reopen reason"
              placeholder="Cheque 6521 was ticked in error"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              className="w-[340px]"
            />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={discardOpen}
        title="Discard this reconciliation"
        onClose={() => setDiscardOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setDiscardOpen(false)}>Keep it</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={doDiscard}>
              Discard it
            </QbButton>
          </>
        }
      >
        <QbBanner variant="ok" title="Safe to discard">
          Discarding removes the ticks and nothing else. A reconciliation never
          changed the ledger, which is exactly what makes throwing one away
          harmless — any charge or interest you recorded from the statement is a
          real posting and stays.
        </QbBanner>
      </QbModal>
    </QbWindow>
  );
}

function Row({
  label,
  value,
  strong,
  danger,
}: {
  label: string;
  value: number;
  strong?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="flex justify-between gap-4">
      <span className={cn(strong && "font-semibold")}>{label}</span>
      <span
        // A stable hook for the figure. The labels also occur in the prose
        // on this screen, so matching on visible text alone reads the
        // wrong number — which is exactly how it first went wrong.
        data-figure={label}
        className={cn(
          "font-qbMono",
          strong && "font-semibold",
          danger && "text-qb-red",
        )}
      >
        {formatMoney(value)}
      </span>
    </div>
  );
}
