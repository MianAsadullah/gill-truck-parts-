"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { QbButton, QbInput, QbSelect, QbBanner, QbField, QbCheckbox } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconCheckCircle, IconClose, IconVendors } from "@/components/qb/icons";
import { decideWarrantyClaim, updateWarrantyVendorClaim } from "@/server/actions/warranty";
import { formatMoney } from "@/lib/money";

/**
 * Approve, deny, or update the supplier side of a claim.
 *
 * Approving for credit is the only action here that moves money, and it
 * does both halves at once — the credit memo is raised and posted in the
 * same transaction as the decision, so the claim and the customer's
 * account can never disagree about whether they were credited.
 */
export function WarrantyDecision({
  claimId,
  claimNo,
  status,
  soldAmount,
  canDecide,
  vendors,
  vendorId,
  vendorClaimRef,
  vendorCreditExpected,
}: {
  claimId: string;
  claimNo: string;
  status: string;
  soldAmount: number;
  canDecide: boolean;
  vendors: { id: string; companyName: string }[];
  vendorId: string | null;
  vendorClaimRef: string | null;
  vendorCreditExpected: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [approveOpen, setApproveOpen] = React.useState(false);
  const [denyOpen, setDenyOpen] = React.useState(false);
  const [supplierOpen, setSupplierOpen] = React.useState(false);

  const [resolution, setResolution] = React.useState<"CREDIT" | "REPLACEMENT" | "REPAIR">("CREDIT");
  const [restock, setRestock] = React.useState(false);
  const [denyReason, setDenyReason] = React.useState("");

  const [sVendor, setSVendor] = React.useState(vendorId ?? "");
  const [sRef, setSRef] = React.useState(vendorClaimRef ?? "");
  const [sAmount, setSAmount] = React.useState(String(vendorCreditExpected));

  const decide = async (approve: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await decideWarrantyClaim({
        claimId,
        approve,
        resolution: approve ? resolution : "DENIED",
        denyReason: approve ? null : denyReason,
        restock: approve && resolution === "CREDIT" ? restock : false,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setApproveOpen(false);
      setDenyOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const saveSupplier = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await updateWarrantyVendorClaim({
        claimId,
        vendorId: sVendor || null,
        vendorClaimRef: sRef || null,
        vendorCreditExpected: Number(sAmount) || 0,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSupplierOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {status === "OPEN" && canDecide ? (
          <>
            <QbButton size="sm" variant="onTitle" onClick={() => setApproveOpen(true)}>
              <IconCheckCircle /> Approve
            </QbButton>
            <QbButton size="sm" variant="onTitle" onClick={() => setDenyOpen(true)}>
              <IconClose /> Deny
            </QbButton>
          </>
        ) : null}
        {canDecide && status !== "DENIED" ? (
          <QbButton size="sm" variant="onTitle" onClick={() => setSupplierOpen(true)}>
            <IconVendors /> Supplier claim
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
        <QbBanner variant="err" title="Nothing was changed">{error}</QbBanner>
      </QbModal>

      <QbModal
        open={approveOpen}
        title={"Approve claim " + claimNo}
        onClose={() => setApproveOpen(false)}
        width={640}
        footer={
          <>
            <QbButton onClick={() => setApproveOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={() => decide(true)}>
              {busy ? "Approving…" : "Approve"}
            </QbButton>
          </>
        }
      >
        <QbField label="Resolution" labelWidth={150}>
          <QbSelect
            value={resolution}
            onChange={(e) => setResolution(e.target.value as typeof resolution)}
            className="max-w-[320px]"
            aria-label="Resolution"
          >
            <option value="CREDIT">Credit the customer</option>
            <option value="REPLACEMENT">Replacement part issued</option>
            <option value="REPAIR">Repaired</option>
          </QbSelect>
        </QbField>

        {resolution === "CREDIT" ? (
          <>
            <div className="mt-3">
              <QbBanner variant="ok" title={"A credit memo for " + formatMoney(soldAmount) + " will be raised and posted"}>
                In the same transaction as this decision, so the claim and
                the customer&apos;s account cannot disagree.
              </QbBanner>
            </div>
            <label className="flex items-start gap-2 mt-3 text-qb-xs">
              <QbCheckbox
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
                aria-label="Put the failed part back into saleable stock"
              />
              <span>
                Put the failed part back into saleable stock.{" "}
                <strong>Leave this unticked</strong> unless the part turned
                out to be fine — a failed part that goes back on the shelf
                also puts its cost back into inventory, which hides the
                warranty loss.
              </span>
            </label>
          </>
        ) : (
          <div className="mt-3">
            <QbBanner variant="warn" title="No credit will be raised">
              Nothing is posted for a replacement or repair. Issue the
              replacement part on its own invoice at no charge, or record
              the labour as you normally would.
            </QbBanner>
          </div>
        )}
      </QbModal>

      <QbModal
        open={denyOpen}
        title={"Deny claim " + claimNo}
        onClose={() => setDenyOpen(false)}
        width={600}
        footer={
          <>
            <QbButton onClick={() => setDenyOpen(false)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy || denyReason.trim().length < 4}
              onClick={() => decide(false)}
            >
              {busy ? "Denying…" : "Deny the claim"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="The customer keeps the charge">
          Nothing is credited. The reason is recorded against your name in
          the compliance register, because a denied claim is the kind of
          decision a customer comes back about.
        </QbBanner>
        <div className="mt-3">
          <QbField label="Reason" labelWidth={120} required>
            <QbInput
              value={denyReason}
              onChange={(e) => setDenyReason(e.target.value)}
              placeholder="Outside warranty period, misapplication…"
              className="max-w-[380px]"
              autoFocus
            />
          </QbField>
        </div>
      </QbModal>

      <QbModal
        open={supplierOpen}
        title={"Supplier claim on " + claimNo}
        onClose={() => setSupplierOpen(false)}
        width={640}
        footer={
          <>
            <QbButton onClick={() => setSupplierOpen(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={saveSupplier}>
              {busy ? "Saving…" : "Save"}
            </QbButton>
          </>
        }
      >
        <QbBanner variant="ok" title="Recorded, not posted">
          A supplier&apos;s promise is not money. This is the figure to
          chase; the recovery hits the books when an actual vendor credit
          arrives against their account.
        </QbBanner>
        <div className="mt-3 space-y-1">
          <QbField label="Supplier" labelWidth={150}>
            <QbSelect
              value={sVendor}
              onChange={(e) => setSVendor(e.target.value)}
              className="max-w-[360px]"
              aria-label="Supplier"
            >
              <option value="">-- none --</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.companyName}</option>
              ))}
            </QbSelect>
          </QbField>
          <QbField label="Their claim ref" labelWidth={150}>
            <QbInput
              value={sRef}
              onChange={(e) => setSRef(e.target.value)}
              className="max-w-[300px] font-qbMono"
              aria-label="Supplier claim reference"
            />
          </QbField>
          <QbField label="Expect back" labelWidth={150}>
            <QbInput
              type="number"
              step="0.01"
              value={sAmount}
              onChange={(e) => setSAmount(e.target.value)}
              className="max-w-[200px] text-right font-qbMono"
              aria-label="Expected recovery"
            />
          </QbField>
        </div>
      </QbModal>
    </>
  );
}
