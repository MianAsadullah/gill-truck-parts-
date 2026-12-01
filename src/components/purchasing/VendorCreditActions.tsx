"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { QbButton, QbInput, QbBanner, QbField } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconCheckCircle, IconClose, IconDoc } from "@/components/qb/icons";
import { postVendorCredit, applyVendorCredit, voidVendorCredit } from "@/server/actions/vendor-credits";
import { formatMoney, round2 } from "@/lib/money";

export function VendorCreditActions({
  vendorCreditId, creditNo, status, balanceRemaining, canManage, openBills,
}: {
  vendorCreditId: string;
  creditNo: string;
  status: string;
  balanceRemaining: number;
  canManage: boolean;
  openBills: { id: string; billNo: string; billDate: string; balanceDue: number }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [applyOpen, setApplyOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});

  const applications = Object.entries(amounts)
    .map(([billId, v]) => ({ billId, amount: Number(v) || 0 }))
    .filter((a) => a.amount > 0);
  const applying = round2(applications.reduce((s, a) => s + a.amount, 0));
  const over = applying > balanceRemaining + 0.005;

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true); setError(null);
    try {
      const res = await fn();
      if (!res.ok) { setError(res.error ?? "That did not work."); return false; }
      router.refresh();
      return true;
    } finally { setBusy(false); }
  };

  const autoApply = () => {
    let left = balanceRemaining;
    const next: Record<string, string> = {};
    for (const b of openBills) {
      if (left <= 0.005) break;
      const take = Math.min(left, b.balanceDue);
      next[b.id] = take.toFixed(2);
      left = round2(left - take);
    }
    setAmounts(next);
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {status === "DRAFT" && canManage ? (
          <QbButton size="sm" variant="onTitle" disabled={busy}
            onClick={() => run(() => postVendorCredit(vendorCreditId))}>
            <IconCheckCircle /> {busy ? "Posting…" : "Post credit"}
          </QbButton>
        ) : null}
        {status === "OPEN" && balanceRemaining > 0 && canManage ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setApplyOpen(true)}>
            <IconDoc /> Apply to bills
          </QbButton>
        ) : null}
        {(status === "DRAFT" || status === "OPEN") && canManage ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setVoidOpen(true)}>
            <IconClose /> Void
          </QbButton>
        ) : null}
      </div>

      <QbModal
        open={error !== null} title="That did not go through"
        onClose={() => setError(null)} width={620}
        footer={<QbButton variant="primary" onClick={() => setError(null)}>Close</QbButton>}
      >
        <QbBanner variant="err" title="Nothing was changed">{error}</QbBanner>
      </QbModal>

      <QbModal
        open={voidOpen} title={"Void supplier credit " + creditNo}
        onClose={() => setVoidOpen(false)} width={600}
        footer={
          <>
            <QbButton onClick={() => setVoidOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy || reason.trim().length < 4}
              onClick={async () => {
                const okay = await run(() => voidVendorCredit({ vendorCreditId, reason }));
                if (okay) setVoidOpen(false);
              }}>
              {busy ? "Voiding…" : "Void this credit"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="This reverses the posting">
          The shop owes the supplier the full amount again and any returned
          stock comes back on the shelf. A credit already applied to a bill
          cannot be voided until those applications are reversed.
        </QbBanner>
        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Raised in error, supplier disputed…" className="max-w-[380px]" autoFocus />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={applyOpen} title={"Apply " + creditNo + " to bills"}
        onClose={() => setApplyOpen(false)} width={940}
        footer={
          <>
            <span className="mr-auto text-qb-xs text-qb-inkMuted">
              Applying <strong className="text-qb-ink font-qbMono">{formatMoney(applying)}</strong>
              {" "}of {formatMoney(balanceRemaining)} available
            </span>
            <QbButton onClick={autoApply}>Auto-apply oldest first</QbButton>
            <QbButton onClick={() => setApplyOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy || applications.length === 0 || over}
              onClick={async () => {
                const okay = await run(() => applyVendorCredit({ vendorCreditId, applications }));
                if (okay) { setApplyOpen(false); setAmounts({}); }
              }}>
              {busy ? "Applying…" : "Apply"}
            </QbButton>
          </>
        }
      >
        {over ? (
          <QbBanner variant="err" title="More than the credit is worth">
            {formatMoney(applying)} exceeds the {formatMoney(balanceRemaining)} available.
          </QbBanner>
        ) : null}
        {openBills.length === 0 ? (
          <QbBanner variant="ok" title="Nothing outstanding">
            This supplier has no open bills. The credit sits on their account.
          </QbBanner>
        ) : (
          <table className="qb-grid">
            <thead>
              <tr>
                <th style={{ width: 200 }}>Bill</th>
                <th style={{ width: 160 }}>Date</th>
                <th style={{ width: 200 }} className="text-right">Outstanding</th>
                <th style={{ width: 220 }} className="text-right">Apply</th>
                <th>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {openBills.map((b) => (
                <tr key={b.id}>
                  <td className="font-qbMono">{b.billNo}</td>
                  <td className="font-qbMono">{new Date(b.billDate).toLocaleDateString("en-US")}</td>
                  <td className="qb-grid-num">{formatMoney(b.balanceDue)}</td>
                  <td>
                    <QbInput type="number" step="0.01" className="w-full text-right font-qbMono"
                      value={amounts[b.id] ?? ""}
                      onChange={(e) => setAmounts((p) => ({ ...p, [b.id]: e.target.value }))}
                      aria-label={"Apply to " + b.billNo} />
                  </td>
                  <td className="text-right">
                    <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() => setAmounts((p) => ({
                        ...p, [b.id]: Math.min(b.balanceDue, balanceRemaining).toFixed(2),
                      }))}>
                      fill
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QbModal>
    </>
  );
}
