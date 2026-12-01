"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { saveVendorCredit } from "@/server/actions/vendor-credits";
import {
  vendorCreditReasons,
  type VendorCreditValues,
} from "@/lib/validation/vendor-credits";
import { formatMoney, round2 } from "@/lib/money";
import {
  QbWindow, QbButton, QbField, QbInput, QbSelect, QbCheckbox, QbBanner, QbFieldset,
} from "@/components/qb/Ui";
import { IconVendors, IconPlusCircle, IconTrash } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

interface Line {
  productId: string | null;
  accountId: string | null;
  description: string;
  quantity: number;
  unitCost: number;
  returnsStock: boolean;
}

const REASON_LABEL: Record<string, string> = {
  RETURN_TO_VENDOR: "Parts returned to supplier",
  WARRANTY_RECOVERY: "Warranty recovery",
  OVERBILLED: "Overbilled",
  SHORT_SHIPPED: "Short shipped",
  REBATE: "Rebate",
  OTHER: "Other",
};

function todayISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function VendorCreditForm({
  vendors,
  accounts,
  products,
  openBills,
  presetVendorId,
  warrantyClaim,
}: {
  vendors: { id: string; companyName: string }[];
  accounts: { id: string; number: string; name: string }[];
  products: { id: string; sku: string; description: string; averageCost: number }[];
  openBills: { id: string; billNo: string; billDate: string; balanceDue: number }[];
  presetVendorId: string | null;
  warrantyClaim: {
    id: string;
    claimNo: string;
    sku: string;
    description: string;
    productId: string;
    expected: number;
    vendorName: string | null;
  } | null;
}) {
  const router = useRouter();
  const [vendorId, setVendorId] = React.useState(presetVendorId ?? "");
  const [billId, setBillId] = React.useState("");
  const [creditDate, setCreditDate] = React.useState(todayISO());
  const [reason, setReason] = React.useState<string>(
    warrantyClaim ? "WARRANTY_RECOVERY" : "RETURN_TO_VENDOR",
  );
  const [memo, setMemo] = React.useState(
    warrantyClaim ? "Warranty recovery on " + warrantyClaim.claimNo : "",
  );
  const [lines, setLines] = React.useState<Line[]>(
    warrantyClaim
      ? [
          {
            // A warranty recovery is money back, not stock back: the part
            // was scrapped, so nothing returns to the shelf.
            productId: null,
            accountId: null,
            description:
              "Warranty recovery — " + warrantyClaim.sku + " (" + warrantyClaim.claimNo + ")",
            quantity: 1,
            unitCost: warrantyClaim.expected,
            returnsStock: false,
          },
        ]
      : [],
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<{ id: string; no: string; total: number } | null>(null);

  const total = round2(lines.reduce((s, l) => s + l.quantity * l.unitCost, 0));

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const submit = async (post: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const payload: VendorCreditValues = {
        vendorId,
        billId: billId || null,
        creditDate,
        reason: reason as VendorCreditValues["reason"],
        memo: memo || null,
        warrantyClaimId: warrantyClaim?.id ?? null,
        lines,
      };
      const res = await saveVendorCredit(payload, { post });
      if (!res.ok) { setError(res.error); return; }
      setSaved({ id: res.data.id, no: res.data.creditNo, total: res.data.total });
      router.refresh();
    } finally { setBusy(false); }
  };

  if (saved) {
    return (
      <QbWindow icon={<IconVendors />} title="Supplier Credit">
        <div className="p-3">
          <div className="qb-field-card max-w-[720px] mx-auto text-center py-8 px-6">
            <div className="text-qb-xl font-bold">Credit {saved.no} saved</div>
            <p className="text-qb-md text-qb-inkMuted mt-2">
              {formatMoney(saved.total)} from{" "}
              {vendors.find((v) => v.id === vendorId)?.companyName}. Apply it
              against their open bills to reduce what the shop owes.
            </p>
            <div className="flex items-center justify-center gap-2 mt-6 flex-wrap">
              <QbButton variant="primary" onClick={() => router.push("/dashboard/vendor-credits/" + saved.id)}>
                Open this credit
              </QbButton>
              <QbButton onClick={() => router.push("/dashboard/vendor-credits")}>
                Credit register
              </QbButton>
            </div>
          </div>
        </div>
      </QbWindow>
    );
  }

  return (
    <QbWindow
      icon={<IconVendors />}
      title="Supplier Credit"
      subtitle="— parts back to a supplier, a billing correction, or a warranty recovery"
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {error ? <QbBanner variant="err" title="Could not save this credit">{error}</QbBanner> : null}

        {warrantyClaim ? (
          <QbBanner variant="ok" title={"Recovering warranty claim " + warrantyClaim.claimNo}>
            The expected {formatMoney(warrantyClaim.expected)} has been pre-filled
            as a non-stock line: the failed part was scrapped, so this is money
            back, not inventory back. Posting it links the claim to this credit.
          </QbBanner>
        ) : null}

        <div className="qb-field-card">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
            <QbField label="Supplier" required>
              <QbSelect
                value={vendorId}
                onChange={(e) => { setVendorId(e.target.value); setBillId(""); }}
                className="max-w-[420px]"
                aria-label="Supplier"
                disabled={Boolean(warrantyClaim?.vendorName)}
              >
                <option value="">-- select supplier --</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName}</option>)}
              </QbSelect>
            </QbField>
            <QbField label="Credit date" required>
              <QbInput
                type="date"
                value={creditDate}
                onChange={(e) => setCreditDate(e.target.value)}
                className="max-w-[220px]"
                aria-label="Credit date"
              />
            </QbField>
            <QbField label="Reason" required>
              <QbSelect
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="max-w-[340px]"
                aria-label="Reason"
              >
                {vendorCreditReasons.map((r) => (
                  <option key={r} value={r}>{REASON_LABEL[r]}</option>
                ))}
              </QbSelect>
            </QbField>
            <QbField label="Against bill">
              <QbSelect
                value={billId}
                onChange={(e) => setBillId(e.target.value)}
                className="max-w-[340px]"
                aria-label="Against bill"
              >
                <option value="">-- none --</option>
                {openBills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.billNo} — {formatMoney(b.balanceDue)} outstanding
                  </option>
                ))}
              </QbSelect>
            </QbField>
          </div>
          <div className="border-t border-qb-line mt-2 pt-2">
            <QbField label="Memo" labelWidth={168}>
              <QbInput
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                className="max-w-[560px]"
                aria-label="Memo"
              />
            </QbField>
          </div>
        </div>

        <QbFieldset legend="What the supplier is crediting">
          <div className="px-2 pt-2 pb-1 flex items-center gap-2 flex-wrap">
            <QbButton
              size="sm"
              type="button"
              onClick={() =>
                setLines((ls) => [...ls, {
                  productId: null, accountId: null, description: "",
                  quantity: 1, unitCost: 0, returnsStock: true,
                }])
              }
            >
              <IconPlusCircle /> Add a line
            </QbButton>
            <span className="text-qb-xs text-qb-inkMuted">
              Tick <strong>Stock back</strong> only when the part physically goes
              back to the supplier — that is what takes it off the shelf.
            </span>
          </div>

          <table className="qb-grid min-w-[1340px]">
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th style={{ width: 130 }} className="text-center">Stock back</th>
                <th style={{ width: 280 }}>Part / account</th>
                <th>Description</th>
                <th style={{ width: 120 }} className="text-right">Qty</th>
                <th style={{ width: 150 }} className="text-right">Unit cost</th>
                <th style={{ width: 150 }} className="text-right">Amount</th>
                <th style={{ width: 56 }} />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center text-qb-inkMuted py-6">
                    Nothing yet. Add a line for each part going back or each
                    charge being reversed.
                  </td>
                </tr>
              ) : lines.map((l, i) => (
                <tr key={i} className={cn(!l.returnsStock && "bg-qb-warnBg/30")}>
                  <td className="text-qb-inkMuted">{i + 1}</td>
                  <td className="text-center">
                    <QbCheckbox
                      checked={l.returnsStock}
                      onChange={(e) => setLine(i, {
                        returnsStock: e.target.checked,
                        productId: e.target.checked ? l.productId : null,
                        accountId: e.target.checked ? null : l.accountId,
                      })}
                      aria-label={"Line " + (i + 1) + " stock back"}
                    />
                  </td>
                  <td>
                    {l.returnsStock ? (
                      <QbSelect
                        className="w-full"
                        value={l.productId ?? ""}
                        onChange={(e) => {
                          const prod = products.find((p) => p.id === e.target.value);
                          setLine(i, {
                            productId: e.target.value || null,
                            description: l.description || (prod?.description ?? ""),
                            unitCost: l.unitCost || (prod?.averageCost ?? 0),
                          });
                        }}
                        aria-label={"Line " + (i + 1) + " part"}
                      >
                        <option value="">-- part --</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>{p.sku}</option>
                        ))}
                      </QbSelect>
                    ) : (
                      <QbSelect
                        className="w-full"
                        value={l.accountId ?? ""}
                        onChange={(e) => setLine(i, { accountId: e.target.value || null })}
                        aria-label={"Line " + (i + 1) + " account"}
                      >
                        <option value="">-- account --</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>{a.number} — {a.name}</option>
                        ))}
                      </QbSelect>
                    )}
                  </td>
                  <td>
                    <QbInput
                      className="w-full"
                      value={l.description}
                      onChange={(e) => setLine(i, { description: e.target.value })}
                      aria-label={"Line " + (i + 1) + " description"}
                    />
                  </td>
                  <td>
                    <QbInput
                      type="number" step="0.01"
                      className="w-full text-right font-qbMono"
                      value={String(l.quantity)}
                      onChange={(e) => setLine(i, { quantity: Number(e.target.value) || 0 })}
                      aria-label={"Line " + (i + 1) + " quantity"}
                    />
                  </td>
                  <td>
                    <QbInput
                      type="number" step="0.01"
                      className="w-full text-right font-qbMono"
                      value={String(l.unitCost)}
                      onChange={(e) => setLine(i, { unitCost: Number(e.target.value) || 0 })}
                      aria-label={"Line " + (i + 1) + " unit cost"}
                    />
                  </td>
                  <td className="qb-grid-num font-bold">
                    {formatMoney(round2(l.quantity * l.unitCost))}
                  </td>
                  <td className="text-center">
                    <button
                      type="button"
                      className="qb-btn-icon text-qb-red"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                      aria-label={"Remove line " + (i + 1)}
                    >
                      <IconTrash />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex justify-end">
            <table className="qb-grid w-[420px]">
              <tfoot>
                <tr className="qb-total-row">
                  <td className="font-bold">Credit total</td>
                  <td className="qb-grid-num font-bold w-[170px]">{formatMoney(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </QbFieldset>
      </div>

      <div className="sticky bottom-0 bg-white border-t border-qb-line px-3 py-2 flex items-center gap-2">
        <QbButton type="button" onClick={() => router.push("/dashboard/vendor-credits")}>
          Cancel
        </QbButton>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-qb-xs text-qb-inkMuted mr-2">
            {lines.length} line{lines.length === 1 ? "" : "s"} ·{" "}
            <strong className="text-qb-ink font-qbMono">{formatMoney(total)}</strong>
          </span>
          <QbButton type="button" disabled={busy || !vendorId || lines.length === 0} onClick={() => submit(false)}>
            Save as draft
          </QbButton>
          <QbButton
            type="button" variant="primary"
            disabled={busy || !vendorId || lines.length === 0 || total <= 0}
            onClick={() => submit(true)}
          >
            {busy ? "Posting…" : "Post credit"}
          </QbButton>
        </div>
      </div>
    </QbWindow>
  );
}
