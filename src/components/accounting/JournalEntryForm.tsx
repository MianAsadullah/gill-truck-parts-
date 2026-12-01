"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { postManualEntry } from "@/server/actions/journal";
import { formatMoney, round2 } from "@/lib/money";
import {
  controlRuleFor,
  describeRefusal,
  bankCaution,
  journalTotals,
  describeImbalance,
  validateJournalShape,
  type AccountLike,
} from "@/lib/journal-rules";
import {
  QbButton,
  QbField,
  QbInput,
  QbBanner,
  QbFieldset,
} from "@/components/qb/Ui";

/**
 * The General Journal entry screen.
 *
 * The control-account rule is shown rather than hidden. Every account is
 * in the dropdown, including the ones a manual entry may not touch, and
 * choosing one explains — on that row, naming the account and the door to
 * use instead — why it is refused. Leaving A/R out of the list would be
 * tidier and would teach nobody anything: the accountant would simply
 * wonder where it had gone.
 *
 * The form refuses to post what it knows the server will refuse. It is not
 * the enforcement — `postJournalEntry` and `postManualEntry` are — it just
 * saves a round trip and says so sooner.
 */

export interface JournalAccountOption extends AccountLike {
  id: string;
}

interface Line {
  key: string;
  accountId: string;
  memo: string;
  debit: string;
  credit: string;
}

let seq = 0;
function blank(): Line {
  seq += 1;
  return { key: "l" + seq, accountId: "", memo: "", debit: "", credit: "" };
}

const nz = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? round2(n) : 0;
};

export function JournalEntryForm({
  accounts,
  today,
  closedThrough,
  firstOpen,
}: {
  accounts: JournalAccountOption[];
  today: string;
  closedThrough: string | null;
  firstOpen: string | null;
}) {
  const router = useRouter();
  const [entryDate, setEntryDate] = React.useState(firstOpen && firstOpen > today ? firstOpen : today);
  const [memo, setMemo] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [lines, setLines] = React.useState<Line[]>([blank(), blank()]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [posted, setPosted] = React.useState<string | null>(null);

  const byId = React.useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  const set = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const shaped = lines.map((l) => ({
    accountNumber: byId.get(l.accountId)?.number ?? null,
    debit: nz(l.debit),
    credit: nz(l.credit),
  }));

  const totals = journalTotals(shaped);
  const imbalance = describeImbalance(totals.difference);
  const problems = validateJournalShape(shaped);

  /* Per-row refusals, so the message sits next to the line that caused it. */
  const refusals = lines.map((l) => {
    const a = byId.get(l.accountId);
    if (!a) return null;
    if (nz(l.debit) === 0 && nz(l.credit) === 0) return null;
    const rule = controlRuleFor(a);
    return rule ? describeRefusal(a, rule) : null;
  });
  const cautions = lines.map((l) => {
    const a = byId.get(l.accountId);
    if (!a) return null;
    if (nz(l.debit) === 0 && nz(l.credit) === 0) return null;
    return bankCaution(a);
  });

  const blocked =
    refusals.some(Boolean) ||
    problems.length > 0 ||
    memo.trim().length < 5 ||
    !entryDate;

  const submit = async () => {
    setBusy(true);
    setError(null);
    setPosted(null);
    try {
      const res = await postManualEntry({
        entryDate,
        memo: memo.trim(),
        reference: reference.trim() || null,
        lines: lines
          .filter((l) => nz(l.debit) !== 0 || nz(l.credit) !== 0)
          .map((l) => ({
            key: l.key,
            accountId: l.accountId,
            debit: nz(l.debit),
            credit: nz(l.credit),
            memo: l.memo.trim() || null,
          })),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPosted(
        "Posted " +
          res.data.entryNo +
          " for " +
          formatMoney(res.data.total) +
          ".",
      );
      setLines([blank(), blank()]);
      setMemo("");
      setReference("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-3 space-y-3">
      {error ? (
        <QbBanner variant="err" title="Not posted">
          {error}
        </QbBanner>
      ) : null}
      {posted ? (
        <QbBanner variant="ok" title="Posted">
          {posted}{" "}
          <Link href="/dashboard/accounting/journal" className="text-qb-blue hover:underline">
            See the journal
          </Link>
        </QbBanner>
      ) : null}

      <QbBanner variant="warn" title="This is the one posting with no document behind it">
        Everything else in this system records something that happened — an
        invoice was raised, parts arrived, a cheque was printed. A journal
        entry only asserts. That makes it the right tool for depreciation, an
        accrual or a correction, and the only tool that can contradict the
        rest of the books rather than describe them. The memo is the sole
        explanation it will ever carry, so write it for whoever reads it in
        eleven months.
      </QbBanner>

      {closedThrough ? (
        <QbBanner variant="warn" title={"The books are closed through " + closedThrough}>
          Nothing can be posted on or before that date. The earliest date that
          will post is <strong>{firstOpen}</strong>.
        </QbBanner>
      ) : null}

      <QbFieldset legend="Entry">
        <div className="p-2 flex flex-wrap items-end gap-3">
          <QbField label="Date" labelWidth={90}>
            <QbInput
              id="je-date"
              type="date"
              aria-label="Entry date"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="w-[150px]"
            />
          </QbField>
          <QbField label="Reference" labelWidth={90}>
            <QbInput
              id="je-reference"
              aria-label="Reference"
              placeholder="optional — DEP-2026-11"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className="w-[180px]"
            />
          </QbField>
          <QbField label="Memo" labelWidth={90}>
            <QbInput
              id="je-memo"
              aria-label="Memo"
              placeholder="November depreciation — shop equipment and vehicles"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="w-[420px]"
            />
          </QbField>
        </div>
      </QbFieldset>

      <QbFieldset legend="Distribution">
        <div className="p-2 space-y-2">
          <table className="qb-grid qb-grid-sub bg-white">
            <thead>
              <tr>
                <th className="w-[300px]">Account</th>
                <th>Memo</th>
                <th className="w-[120px] text-right">Debit</th>
                <th className="w-[120px] text-right">Credit</th>
                <th className="w-[40px]" />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <React.Fragment key={line.key}>
                  <tr>
                    <td className="p-0">
                      <select
                        className="qb-cell-input"
                        aria-label={"Account for line " + (i + 1)}
                        value={line.accountId}
                        onChange={(e) => set(i, { accountId: e.target.value })}
                      >
                        <option value="">-- account --</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.number} {a.name}
                            {controlRuleFor(a) ? "  (not by hand)" : ""}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-0">
                      <input
                        className="qb-cell-input"
                        aria-label={"Memo for line " + (i + 1)}
                        value={line.memo}
                        onChange={(e) => set(i, { memo: e.target.value })}
                      />
                    </td>
                    <td className="p-0">
                      <input
                        className="qb-cell-input qb-cell-input-num"
                        type="number"
                        step="0.01"
                        aria-label={"Debit for line " + (i + 1)}
                        value={line.debit}
                        onChange={(e) =>
                          set(i, {
                            debit: e.target.value,
                            // One column at a time. Typing in Debit clears
                            // Credit, because a line with both is refused
                            // by the ledger and there is no reason to let
                            // someone build one.
                            credit: e.target.value ? "" : line.credit,
                          })
                        }
                      />
                    </td>
                    <td className="p-0">
                      <input
                        className="qb-cell-input qb-cell-input-num"
                        type="number"
                        step="0.01"
                        aria-label={"Credit for line " + (i + 1)}
                        value={line.credit}
                        onChange={(e) =>
                          set(i, {
                            credit: e.target.value,
                            debit: e.target.value ? "" : line.debit,
                          })
                        }
                      />
                    </td>
                    <td className="text-center">
                      {lines.length > 2 ? (
                        <button
                          type="button"
                          className="qb-btn-icon"
                          aria-label={"Remove line " + (i + 1)}
                          onClick={() =>
                            setLines((prev) => prev.filter((_, idx) => idx !== i))
                          }
                        >
                          ×
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {refusals[i] ? (
                    <tr>
                      <td colSpan={5} className="p-1">
                        <QbBanner variant="err" title={"Line " + (i + 1) + " cannot post here"}>
                          <span data-refusal={"line-" + (i + 1)}>{refusals[i]}</span>
                        </QbBanner>
                      </td>
                    </tr>
                  ) : cautions[i] ? (
                    <tr>
                      <td colSpan={5} className="p-1">
                        <QbBanner variant="warn" title={"Line " + (i + 1) + " touches a bank account"}>
                          <span data-caution={"line-" + (i + 1)}>{cautions[i]}</span>
                        </QbBanner>
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr className="qb-total-row">
                <td colSpan={2} className="text-right font-semibold">
                  Totals
                </td>
                <td className="qb-grid-num font-semibold">
                  <span data-figure="Debits">{formatMoney(totals.debit)}</span>
                </td>
                <td className="qb-grid-num font-semibold">
                  <span data-figure="Credits">{formatMoney(totals.credit)}</span>
                </td>
                <td />
              </tr>
              <tr>
                <td colSpan={2} className="text-right">
                  Difference
                </td>
                <td colSpan={2} className="qb-grid-num">
                  <span
                    data-figure="Difference"
                    className={totals.isBalanced ? "" : "text-qb-red font-semibold"}
                  >
                    {formatMoney(Math.abs(totals.difference))}
                  </span>
                </td>
                <td />
              </tr>
            </tfoot>
          </table>

          <div className="flex items-center gap-2">
            <QbButton onClick={() => setLines((prev) => [...prev, blank()])}>
              Add a line
            </QbButton>
            <QbButton
              id="je-post"
              variant="primary"
              disabled={busy || blocked}
              onClick={submit}
            >
              {busy ? "Posting…" : "Post the entry"}
            </QbButton>
            {totals.isBalanced && totals.lineCount >= 2 ? (
              <span className="text-[11px] text-qb-inkMuted" data-state="balanced">
                Balanced.
              </span>
            ) : null}
          </div>

          {imbalance ? (
            <QbBanner variant="warn" title="This entry does not balance">
              <span data-hint="imbalance">{imbalance}</span>
            </QbBanner>
          ) : null}
        </div>
      </QbFieldset>
    </div>
  );
}
