"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { QbButton, QbInput, QbBanner, QbField } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconCheckCircle, IconClose, IconDoc, IconCheque } from "@/components/qb/icons";
import { postCreditMemo, applyCredit, voidCreditMemo } from "@/server/actions/credits";
import { refundCreditMemo } from "@/server/actions/refunds";
import { formatMoney, round2 } from "@/lib/money";

interface OpenInvoice {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  balanceDue: number;
}

export interface RefundChequebook {
  id: string;
  name: string;
  glLabel: string;
}

/**
 * Toolbar for one credit memo.
 *
 * A draft can be approved (which posts it) or voided outright. Once posted
 * the credit sits on the customer's account until it is applied against
 * invoices. Applying is deliberately a separate step: a credit that is
 * auto-consumed by the oldest invoice is a credit nobody can explain to the
 * customer who asks where theirs went.
 */
export function CreditMemoActions({
  creditMemoId,
  creditMemoNo,
  status,
  balanceRemaining,
  canApprove,
  openInvoices,
  canRefund,
  chequebooks,
  today,
  pendingRefund,
}: {
  creditMemoId: string;
  creditMemoNo: string;
  status: string;
  balanceRemaining: number;
  canApprove: boolean;
  openInvoices: OpenInvoice[];
  /** sales.refund_credit — the accountant and the admin. */
  canRefund: boolean;
  chequebooks: RefundChequebook[];
  today: string;
  /** A draft refund cheque already raised for this credit, if any. */
  pendingRefund: { id: string; chequeNumber: number } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [applyOpen, setApplyOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});

  const post = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await postCreditMemo(creditMemoId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const doVoid = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await voidCreditMemo({ creditMemoId, reason });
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

  const applications = Object.entries(amounts)
    .map(([invoiceId, v]) => ({ invoiceId, amount: Number(v) || 0 }))
    .filter((a) => a.amount > 0);
  const applyingTotal = round2(applications.reduce((s, a) => s + a.amount, 0));
  const overApplied = applyingTotal > balanceRemaining + 0.005;

  const doApply = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await applyCredit({ creditMemoId, applications });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setApplyOpen(false);
      setAmounts({});
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  /** Fill each invoice oldest-first until the credit runs out. */
  const autoApply = () => {
    let left = balanceRemaining;
    const next: Record<string, string> = {};
    for (const inv of openInvoices) {
      if (left <= 0.005) break;
      const take = Math.min(left, inv.balanceDue);
      next[inv.id] = take.toFixed(2);
      left = round2(left - take);
    }
    setAmounts(next);
  };

  /* ── refunding ────────────────────────────────────────────────────── */
  const [refundOpen, setRefundOpen] = React.useState(false);
  const [refundBank, setRefundBank] = React.useState(chequebooks[0]?.id ?? "");
  const [refundDate, setRefundDate] = React.useState(today);
  const [refundMemo, setRefundMemo] = React.useState("");
  const [refunded, setRefunded] = React.useState<
    { chequeId: string; chequeNumber: number; amount: number } | null
  >(null);

  const doRefund = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await refundCreditMemo({
        creditMemoId,
        bankAccountId: refundBank,
        paymentDate: refundDate,
        memo: refundMemo.trim() || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRefundOpen(false);
      setRefunded(res.data);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {status === "DRAFT" && canApprove ? (
          <QbButton size="sm" variant="onTitle" disabled={busy} onClick={post}>
            <IconCheckCircle /> {busy ? "Posting…" : "Approve & post"}
          </QbButton>
        ) : null}

        {status === "OPEN" && balanceRemaining > 0 && canApprove ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setApplyOpen(true)}>
            <IconDoc /> Apply to invoices
          </QbButton>
        ) : null}

        {(status === "DRAFT" || status === "OPEN") && canApprove ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setVoidOpen(true)}>
            <IconClose /> Void
          </QbButton>
        ) : null}

        {status === "OPEN" && balanceRemaining > 0 && canRefund && !pendingRefund ? (
          <QbButton
            id="refund-open"
            size="sm"
            variant="onTitle"
            onClick={() => setRefundOpen(true)}
          >
            <IconCheque /> Refund by cheque…
          </QbButton>
        ) : null}

        {pendingRefund ? (
          <a
            href={"/dashboard/cheques/" + pendingRefund.id}
            className="text-[11px] underline"
            data-pending-refund={String(pendingRefund.chequeNumber)}
          >
            Refund cheque #{pendingRefund.chequeNumber} awaiting printing
          </a>
        ) : null}
      </div>

      {/* a refusal is read in full, not truncated into the title bar */}
      <QbModal
        open={error !== null}
        title="That did not go through"
        onClose={() => setError(null)}
        width={620}
        footer={
          <QbButton variant="primary" onClick={() => setError(null)}>
            Close
          </QbButton>
        }
      >
        <QbBanner variant="err" title="Nothing was posted">
          {error}
        </QbBanner>
      </QbModal>

      <QbModal
        open={voidOpen}
        title={"Void credit memo " + creditMemoNo}
        onClose={() => setVoidOpen(false)}
        width={600}
        footer={
          <>
            <QbButton onClick={() => setVoidOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || reason.trim().length < 4}
              onClick={doVoid}
            >
              {busy ? "Voiding…" : "Void this credit"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="This reverses the posting">
          The customer owes the full amount again, any restocked parts come
          back off the shelf, and returned cores go back out as outstanding.
          A credit that has been applied to an invoice cannot be voided until
          those applications are reversed.
        </QbBanner>
        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Raised in error, wrong customer…"
              className="max-w-[380px]"
              autoFocus
            />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={applyOpen}
        title={"Apply " + creditMemoNo + " to invoices"}
        onClose={() => setApplyOpen(false)}
        width={940}
        footer={
          <>
            <span className="mr-auto text-qb-xs text-qb-inkMuted">
              Applying{" "}
              <strong className="text-qb-ink font-qbMono">
                {formatMoney(applyingTotal)}
              </strong>{" "}
              of {formatMoney(balanceRemaining)} available
            </span>
            <QbButton onClick={autoApply}>Auto-apply oldest first</QbButton>
            <QbButton onClick={() => setApplyOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || applications.length === 0 || overApplied}
              onClick={doApply}
            >
              {busy ? "Applying…" : "Apply"}
            </QbButton>
          </>
        }
      >
        {overApplied ? (
          <QbBanner variant="err" title="More than the credit is worth">
            {formatMoney(applyingTotal)} exceeds the {formatMoney(balanceRemaining)}{" "}
            still available on this credit.
          </QbBanner>
        ) : null}

        {openInvoices.length === 0 ? (
          <QbBanner variant="ok" title="Nothing outstanding">
            This customer has no open invoices. The credit stays on their
            account until they do.
          </QbBanner>
        ) : (
          <table className="qb-grid">
            <thead>
              <tr>
                <th style={{ width: 200 }}>Invoice</th>
                <th style={{ width: 160 }}>Date</th>
                <th style={{ width: 200 }} className="text-right">
                  Outstanding
                </th>
                <th style={{ width: 220 }} className="text-right">
                  Apply
                </th>
                <th>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {openInvoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="font-qbMono">{inv.invoiceNo}</td>
                  <td className="font-qbMono">
                    {new Date(inv.invoiceDate).toLocaleDateString("en-US")}
                  </td>
                  <td className="qb-grid-num">{formatMoney(inv.balanceDue)}</td>
                  <td>
                    <QbInput
                      type="number"
                      step="0.01"
                      className="w-full text-right font-qbMono"
                      value={amounts[inv.id] ?? ""}
                      onChange={(e) =>
                        setAmounts((p) => ({ ...p, [inv.id]: e.target.value }))
                      }
                      aria-label={"Apply to " + inv.invoiceNo}
                    />
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() =>
                        setAmounts((p) => ({
                          ...p,
                          [inv.id]: Math.min(inv.balanceDue, balanceRemaining).toFixed(2),
                        }))
                      }
                    >
                      fill
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QbModal>
      {refunded ? (
        <QbModal
          open
          title={"Refund cheque #" + refunded.chequeNumber + " raised"}
          onClose={() => setRefunded(null)}
          footer={
            <>
              <QbButton onClick={() => setRefunded(null)}>Close</QbButton>
              <QbButton
                variant="primary"
                onClick={() => {
                  window.location.href = "/dashboard/cheques/" + refunded.chequeId;
                }}
              >
                Go to the cheque
              </QbButton>
            </>
          }
        >
          <QbBanner variant="ok" title="Raised as a draft — not yet paid">
            <span data-refund-raised={String(refunded.chequeNumber)}>
              Cheque #{refunded.chequeNumber} for {formatMoney(refunded.amount)} is
              waiting to be printed. Printing it is what posts the refund and
              takes the credit off {creditMemoNo} — until then the credit is
              still on the customer&apos;s account, and voiding the cheque puts
              it back.
            </span>
          </QbBanner>
        </QbModal>
      ) : null}

      <QbModal
        open={refundOpen}
        title={"Refund " + creditMemoNo}
        onClose={() => setRefundOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setRefundOpen(false)}>Cancel</QbButton>
            <QbButton
              id="refund-confirm"
              variant="primary"
              disabled={busy || !refundBank || !refundDate}
              onClick={doRefund}
            >
              {busy ? "Working…" : "Raise the cheque"}
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="warn" title="This pays the customer back in cash">
            The unapplied part of this credit —{" "}
            <strong>{formatMoney(balanceRemaining)}</strong> — comes off the
            customer&apos;s account and goes out as a cheque. There is no
            amount to type: a refund returns exactly what is unapplied, because
            letting someone key a figure here is how a cheque and a credit come
            to disagree. Apply the credit to an invoice instead if the customer
            is still buying.
          </QbBanner>
          <QbField label="Draw on" labelWidth={120}>
            <select
              id="refund-bank"
              aria-label="Chequebook"
              className="qb-select w-[300px]"
              value={refundBank}
              onChange={(e) => setRefundBank(e.target.value)}
            >
              {chequebooks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.glLabel})
                </option>
              ))}
            </select>
          </QbField>
          <QbField label="Cheque date" labelWidth={120}>
            <QbInput
              id="refund-date"
              type="date"
              aria-label="Cheque date"
              value={refundDate}
              onChange={(e) => setRefundDate(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <QbField label="Memo" labelWidth={120}>
            <QbInput
              id="refund-memo"
              aria-label="Cheque memo"
              placeholder={"Refund of credit memo " + creditMemoNo}
              value={refundMemo}
              onChange={(e) => setRefundMemo(e.target.value)}
              className="w-[320px]"
            />
          </QbField>
          <div className="text-[11px] text-qb-inkMuted">
            The cheque is raised as a draft. Printing it posts the refund, which
            is the same rule every other cheque in this system follows.
          </div>
        </div>
      </QbModal>

    </>
  );
}
