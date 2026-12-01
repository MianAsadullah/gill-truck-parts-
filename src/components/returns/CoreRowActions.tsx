"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QbButton, QbInput, QbBanner, QbField } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { waiveCoreDeposit } from "@/server/actions/credits";
import { formatMoney } from "@/lib/money";

/**
 * Per-row actions on the core register.
 *
 * Two outcomes for an outstanding core: the old unit comes back (a credit
 * memo, which refunds the deposit) or it never does (a write-off, which
 * keeps it). Both are one click from the row, because a register you have
 * to leave in order to act on is a register nobody keeps current.
 */
export function CoreRowActions({
  coreDepositId,
  sku,
  customerName,
  totalCharge,
  canWaive,
  canCredit,
  returnHref,
}: {
  coreDepositId: string;
  sku: string;
  customerName: string;
  totalCharge: number;
  canWaive: boolean;
  canCredit: boolean;
  returnHref: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const waive = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await waiveCoreDeposit({ coreDepositId, reason });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {canCredit ? (
          <Link href={returnHref} className="qb-btn qb-btn-sm">
            Core returned
          </Link>
        ) : null}
        {canWaive ? (
          <button
            type="button"
            className="text-qb-xs text-qb-blue hover:underline"
            onClick={() => setOpen(true)}
          >
            write off
          </button>
        ) : null}
      </div>

      <QbModal
        open={open}
        title={"Write off the core on " + sku}
        onClose={() => setOpen(false)}
        width={600}
        footer={
          <>
            <QbButton onClick={() => setOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || reason.trim().length < 4}
              onClick={waive}
            >
              {busy ? "Writing off…" : "Write it off"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="The shop keeps the deposit">
          {customerName} will not be credited the {formatMoney(totalCharge)}{" "}
          deposit on {sku}. Nothing moves in the ledger — the charge was booked
          as income when the part was sold and stays earned. This only closes
          the register row so the outstanding list tells the truth.
        </QbBanner>

        {error ? (
          <div className="mt-3">
            <QbBanner variant="err" title="Not written off">
              {error}
            </QbBanner>
          </div>
        ) : null}

        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Past the return window, core scrapped…"
              className="max-w-[380px]"
              autoFocus
            />
          </QbField>
        </div>
        <p className="text-qb-xs text-qb-inkMuted mt-2">
          Recorded in the audit trail against your name.
        </p>
      </QbModal>
    </>
  );
}
