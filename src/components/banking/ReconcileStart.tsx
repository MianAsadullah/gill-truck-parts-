"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { startReconciliation } from "@/server/actions/reconciliation";
import { formatMoney, parseMoneyInput } from "@/lib/money";
import {
  QbButton,
  QbField,
  QbInput,
  QbSelect,
  QbBanner,
  QbFieldset,
} from "@/components/qb/Ui";

interface BankChoice {
  id: string;
  name: string;
  glLabel: string;
  hasOpen: boolean;
  openId: string | null;
  lastProvedOn: string | null;
  openingBalance: number;
}

function todayISO() {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/**
 * Starting a reconciliation.
 *
 * Two fields, because only two things are genuinely unknown to the
 * system: which statement, and what it says at the bottom. The opening
 * balance is NOT asked for — it is whatever the last proved
 * reconciliation closed at, shown here as a read-only figure so the
 * bookkeeper can see the chain rather than being trusted to retype it.
 */
export function ReconcileStart({ banks }: { banks: BankChoice[] }) {
  const router = useRouter();
  const [bankAccountId, setBankAccountId] = React.useState(
    banks.find((b) => !b.hasOpen)?.id ?? banks[0]?.id ?? "",
  );
  const [statementDate, setStatementDate] = React.useState(todayISO());
  const [balanceText, setBalanceText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const chosen = banks.find((b) => b.id === bankAccountId) ?? null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const parsed = parseMoneyInput(balanceText);
      if (parsed === null) {
        setError("Enter the closing balance shown on the statement.");
        return;
      }
      const res = await startReconciliation({
        bankAccountId,
        statementDate,
        statementBalance: parsed,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push("/dashboard/accounting/reconcile/" + res.data.id);
    } finally {
      setBusy(false);
    }
  };

  if (banks.length === 0) return null;

  return (
    <QbFieldset legend="Start a reconciliation">
      <div className="p-2 space-y-2">
        {error ? (
          <QbBanner variant="err" title="Not started">
            {error}
          </QbBanner>
        ) : null}

        <div className="flex flex-wrap items-end gap-3">
          <QbField label="Account" labelWidth={144}>
            <QbSelect
              id="rec-bank"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              className="w-[280px]"
            >
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} — {b.glLabel}
                </option>
              ))}
            </QbSelect>
          </QbField>

          <QbField label="Statement closing date" labelWidth={200}>
            <QbInput
              id="rec-date"
              type="date"
              value={statementDate}
              onChange={(e) => setStatementDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>

          <QbField label="Closing balance" labelWidth={160}>
            <QbInput
              id="rec-balance"
              inputMode="decimal"
              placeholder="0.00"
              aria-label="Statement closing balance"
              value={balanceText}
              onChange={(e) => setBalanceText(e.target.value)}
              className="w-[150px] text-right font-qbMono"
            />
          </QbField>

          <QbButton variant="primary" disabled={busy || !bankAccountId} onClick={submit}>
            {busy ? "Starting…" : "Start reconciling"}
          </QbButton>
        </div>

        {chosen ? (
          <div className="text-[11px] text-qb-inkMuted">
            {chosen.hasOpen ? (
              <>
                <strong>{chosen.name}</strong> already has a reconciliation open.
                Finish or discard that one first.
              </>
            ) : chosen.lastProvedOn ? (
              <>
                Opens at <strong>{formatMoney(chosen.openingBalance)}</strong>, the
                balance proved to {chosen.lastProvedOn}. That figure is carried
                forward, not typed.
              </>
            ) : (
              <>
                First reconciliation on this account: it opens at{" "}
                <strong>0.00</strong> and every movement the bank has ever shown
                is waiting to be ticked.
              </>
            )}
          </div>
        ) : null}
      </div>
    </QbFieldset>
  );
}
