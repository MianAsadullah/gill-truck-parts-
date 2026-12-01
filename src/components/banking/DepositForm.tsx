"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { recordDeposit, voidDeposit } from "@/server/actions/deposits";
import { formatMoney, round2 } from "@/lib/money";
import {
  QbWindow, QbButton, QbField, QbInput, QbSelect, QbCheckbox, QbBanner, QbFieldset, QbPill, QbEmpty,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconPayment, IconBank, IconClose } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

interface WaitingPayment {
  id: string;
  paymentNo: string;
  paymentDate: string;
  customerName: string;
  method: string;
  referenceNo: string | null;
  amount: number;
}
interface RecentDeposit {
  id: string;
  depositNo: string;
  depositDate: string;
  account: string;
  total: number;
  count: number;
  status: string;
  by: string;
  memo: string | null;
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function DepositForm({
  banks,
  undepositedBalance,
  waiting,
  recent,
}: {
  banks: { id: string; number: string; name: string }[];
  undepositedBalance: number;
  waiting: WaitingPayment[];
  recent: RecentDeposit[];
}) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  const [accountId, setAccountId] = React.useState(banks[0]?.id ?? "");
  const [depositDate, setDepositDate] = React.useState(todayISO());
  const [memo, setMemo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [voidTarget, setVoidTarget] = React.useState<RecentDeposit | null>(null);
  const [voidReason, setVoidReason] = React.useState("");

  const chosen = waiting.filter((w) => picked[w.id]);
  const slipTotal = round2(chosen.reduce((s, w) => s + w.amount, 0));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await recordDeposit({
        accountId,
        depositDate,
        memo: memo || null,
        paymentIds: chosen.map((c) => c.id),
      });
      if (!res.ok) { setError(res.error); return; }
      setDone(
        res.data.depositNo + " — " + formatMoney(res.data.total) + " from " +
        res.data.count + " payment" + (res.data.count === 1 ? "" : "s"),
      );
      setPicked({});
      setMemo("");
      router.refresh();
    } finally { setBusy(false); }
  };

  const doVoid = async () => {
    if (!voidTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await voidDeposit({ depositId: voidTarget.id, reason: voidReason });
      if (!res.ok) { setError(res.error); return; }
      setVoidTarget(null);
      setVoidReason("");
      router.refresh();
    } finally { setBusy(false); }
  };

  return (
    <QbWindow
      icon={<IconPayment />}
      title="Record Deposits"
      subtitle="— take the day's payments to the bank"
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {error ? <QbBanner variant="err" title="Not recorded">{error}</QbBanner> : null}
        {done ? <QbBanner variant="ok" title={"Deposit " + done}>
          The bank account has been debited and Undeposited Funds cleared by
          the same amount — one ledger line to match one statement line.
        </QbBanner> : null}

        <QbBanner variant="ok" title="Why payments wait here">
          Eleven cheques taken on Tuesday show up as one line on Wednesday&apos;s
          statement. Payments land in <strong>1100 Undeposited Funds</strong>
          {" "}until someone banks them, so the ledger can carry that one line
          too. A card settlement taken straight to a bank account never
          appears on this screen.
        </QbBanner>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_470px] gap-3 items-start">
          <QbFieldset legend="Payments awaiting deposit">
            {waiting.length === 0 ? (
              <QbEmpty>Nothing is waiting to be banked.</QbEmpty>
            ) : (
              <table className="qb-grid min-w-[1000px]">
                <thead>
                  <tr>
                    <th style={{ width: 54 }} />
                    <th style={{ width: 150 }}>Payment</th>
                    <th style={{ width: 130 }}>Date</th>
                    <th>Customer</th>
                    <th style={{ width: 130 }}>Method</th>
                    <th style={{ width: 150 }}>Reference</th>
                    <th style={{ width: 160 }} className="text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {waiting.map((w) => (
                    <tr
                      key={w.id}
                      className={cn("cursor-pointer", picked[w.id] && "bg-qb-gridSelect")}
                      onClick={() => setPicked((p) => ({ ...p, [w.id]: !p[w.id] }))}
                    >
                      <td className="text-center">
                        <QbCheckbox
                          checked={Boolean(picked[w.id])}
                          onChange={(e) => setPicked((p) => ({ ...p, [w.id]: e.target.checked }))}
                          aria-label={"Bank payment " + w.paymentNo}
                        />
                      </td>
                      <td className="font-qbMono">{w.paymentNo}</td>
                      <td className="font-qbMono">{new Date(w.paymentDate).toLocaleDateString("en-US")}</td>
                      <td className="truncate">{w.customerName}</td>
                      <td className="text-qb-xs">{w.method}</td>
                      <td className="font-qbMono text-qb-xs">{w.referenceNo ?? ""}</td>
                      <td className="qb-grid-num font-bold">{formatMoney(w.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-qb-grid-header font-bold">
                    <td colSpan={6} className="border border-qb-gridLine px-1 text-right">
                      Awaiting deposit ({waiting.length})
                    </td>
                    <td className="border border-qb-gridLine px-1 qb-grid-num">
                      {formatMoney(undepositedBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
            <div className="px-2 py-1 flex gap-2">
              <QbButton
                size="sm"
                type="button"
                onClick={() =>
                  setPicked(Object.fromEntries(waiting.map((w) => [w.id, true])))
                }
                disabled={waiting.length === 0}
              >
                Select all
              </QbButton>
              <QbButton size="sm" type="button" onClick={() => setPicked({})}>
                Clear
              </QbButton>
            </div>
          </QbFieldset>

          <div className="qb-field-card">
            <div className="qb-field-card-row border-b-0">
              <span className="qb-card-heading flex items-center gap-2">
                <IconBank /> Deposit slip
              </span>
            </div>
            <div className="px-3 pb-3 space-y-1">
              <QbField label="Into" labelWidth={110} required>
                <QbSelect
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full"
                  aria-label="Bank account"
                >
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>{b.number} — {b.name}</option>
                  ))}
                </QbSelect>
              </QbField>
              <QbField label="Date" labelWidth={110} required>
                <QbInput
                  type="date"
                  value={depositDate}
                  onChange={(e) => setDepositDate(e.target.value)}
                  className="max-w-[200px]"
                  aria-label="Deposit date"
                />
              </QbField>
              <QbField label="Memo" labelWidth={110}>
                <QbInput
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  className="w-full"
                  placeholder="optional"
                  aria-label="Deposit memo"
                />
              </QbField>

              <div className="border-t border-qb-line mt-3 pt-3">
                <div className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">
                  Slip total — must match what you hand the teller
                </div>
                <div className="font-qbMono text-qb-2xl font-bold" aria-label="Slip total">
                  {formatMoney(slipTotal)}
                </div>
                <div className="text-qb-xs text-qb-inkMuted">
                  {chosen.length} payment{chosen.length === 1 ? "" : "s"} selected
                </div>
              </div>

              <QbButton
                variant="primary"
                className="w-full mt-3"
                disabled={busy || chosen.length === 0 || !accountId}
                onClick={submit}
              >
                {busy ? "Recording…" : "Record deposit"}
              </QbButton>
            </div>
          </div>
        </div>

        <QbFieldset legend="Recent deposits">
          {recent.length === 0 ? (
            <QbEmpty>No deposits recorded yet.</QbEmpty>
          ) : (
            <table className="qb-grid min-w-[1160px]">
              <thead>
                <tr>
                  <th style={{ width: 150 }}>No.</th>
                  <th style={{ width: 130 }}>Date</th>
                  <th style={{ width: 300 }}>Into</th>
                  <th>Memo</th>
                  <th style={{ width: 90 }} className="text-center">Pmts</th>
                  <th style={{ width: 70 }}>By</th>
                  <th style={{ width: 140 }}>Status</th>
                  <th style={{ width: 160 }} className="text-right">Total</th>
                  <th style={{ width: 110 }} />
                </tr>
              </thead>
              <tbody>
                {recent.map((d) => (
                  <tr key={d.id} className={cn(d.status === "VOID" && "text-qb-inkDisabled")}>
                    <td className="font-qbMono">{d.depositNo}</td>
                    <td className="font-qbMono">{new Date(d.depositDate).toLocaleDateString("en-US")}</td>
                    <td className="font-qbMono text-qb-xs truncate">{d.account}</td>
                    <td className="truncate">{d.memo ?? ""}</td>
                    <td className="text-center text-qb-inkMuted">{d.count}</td>
                    <td>{d.by}</td>
                    <td><QbPill status={d.status} /></td>
                    <td className={cn("qb-grid-num font-bold", d.status === "VOID" && "line-through")}>
                      {formatMoney(d.total)}
                    </td>
                    <td className="text-center">
                      {d.status === "POSTED" ? (
                        <button
                          type="button"
                          className="text-qb-xs text-qb-blue hover:underline"
                          onClick={() => setVoidTarget(d)}
                        >
                          void
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QbFieldset>
      </div>

      <QbModal
        open={voidTarget !== null}
        title={"Void deposit " + (voidTarget?.depositNo ?? "")}
        onClose={() => setVoidTarget(null)}
        width={600}
        footer={
          <>
            <QbButton onClick={() => setVoidTarget(null)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || voidReason.trim().length < 4}
              onClick={doVoid}
            >
              {busy ? "Voiding…" : "Void this deposit"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="The money goes back to Undeposited Funds">
          <IconClose /> The bank account is credited back and every payment on
          this slip is released to be banked again. Use this when a slip was
          keyed wrong or the bank rejected it.
        </QbBanner>
        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Keyed to the wrong account, slip rejected…"
              className="max-w-[380px]"
              autoFocus
            />
          </QbField>
        </div>
      </QbModal>
    </QbWindow>
  );
}
