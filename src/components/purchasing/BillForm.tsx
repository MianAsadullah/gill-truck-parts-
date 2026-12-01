"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createBill } from "@/server/actions/bills";
import { getVendorPanel } from "@/server/actions/vendor-panel";
import type { VendorPanelData } from "@/lib/vendor-bills";
import { extend, formatMoney, round2, sumMoney } from "@/lib/money";
import { QbBanner } from "@/components/qb/Ui";
import { BillIcon } from "@/components/purchasing/bill-icons";
import { VendorPanel } from "@/components/purchasing/VendorPanel";

/**
 * Enter Bill — the first tab of Vendor Bills & Payments.
 *
 * Two shapes in one form, which is exactly how QuickBooks does it. Which one
 * you are in is decided by the "Receive / Bill Against" field:
 *
 *   ITEM RECEIPT BILL — a receipt is chosen. The clerk keys the vendor's
 *     invoice number and terms. The amount is fixed at the receipt value and
 *     the lines are read-only, because the inventory and the liability were
 *     already posted when the parts arrived. Re-keying prices here would
 *     create a second liability for the same goods.
 *
 *   EXPENSE BILL — no receipt. Rent, freight, shop supplies. Free-form lines
 *     coded to expense accounts, which post DR expense / CR Accounts Payable.
 */

export interface UnbilledReceipt {
  id: string;
  receiptNo: string;
  receivedDate: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  total: number;
  lines: {
    sku: string | null;
    description: string;
    quantity: number;
    unitCost: number;
    amount: number;
  }[];
}

export interface AccountOption {
  id: string;
  number: string;
  name: string;
}

export interface BillVendorOption {
  id: string;
  vendorNo: string;
  companyName: string;
  termsId: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
}

export interface BillTermsOption {
  id: string;
  name: string;
  netDays: number;
}

interface ExpenseLine {
  key: string;
  accountId: string;
  description: string;
  quantity: string;
  unitCost: string;
}

type AfterSave = "list" | "pay" | "cheque";

const asNumber = (raw: unknown): number => {
  if (raw === "" || raw === null || raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

function newKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return "bl-" + Math.random().toString(36).slice(2);
  }
}

function blankExpense(): ExpenseLine {
  return { key: newKey(), accountId: "", description: "", quantity: "1", unitCost: "" };
}

function toISO(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + days);
  return toISO(d);
}

const LABEL = "mb-1 block text-[14px] font-medium text-qb-ink";
const CONTROL =
  "h-[40px] w-full rounded-qb border border-qb-field bg-white px-3 text-[15px] text-qb-ink " +
  "focus:border-qb-fieldFocus focus:shadow-qb-focus focus:outline-none " +
  "disabled:bg-qb-chromeDark disabled:text-qb-inkMuted";
const CELL =
  "h-[38px] w-full rounded-[6px] border border-transparent bg-transparent px-2 text-[15px] text-qb-ink " +
  "hover:border-qb-field focus:border-qb-fieldFocus focus:bg-white focus:outline-none";
const BTN =
  "flex h-[42px] items-center justify-center gap-2 rounded-qb px-5 text-[15px] font-semibold " +
  "shadow-qb-btn transition disabled:cursor-not-allowed disabled:opacity-60";
const BTN_PLAIN = BTN + " border border-qb-field bg-white text-qb-ink hover:bg-qb-menuHover";
const BTN_BLUE = BTN + " bg-qb-blueDark text-white hover:bg-blue-800";

function Req() {
  return <span className="text-qb-red"> *</span>;
}

export function BillForm({
  vendors,
  expenseAccounts,
  terms,
  unbilledReceipts,
  preselectedReceiptId,
  canPay,
  canCheque,
  canCredit,
}: {
  vendors: BillVendorOption[];
  expenseAccounts: AccountOption[];
  terms: BillTermsOption[];
  unbilledReceipts: UnbilledReceipt[];
  preselectedReceiptId: string | null;
  canPay: boolean;
  canCheque: boolean;
  canCredit: boolean;
}) {
  const router = useRouter();

  const preselected = unbilledReceipts.find((r) => r.id === preselectedReceiptId) ?? null;
  const preVendor = vendors.find((v) => v.id === preselected?.vendorId) ?? null;

  const [receiptId, setReceiptId] = React.useState(preselected?.id ?? "");
  const [vendorId, setVendorId] = React.useState(preselected?.vendorId ?? "");
  const [billNo, setBillNo] = React.useState("");
  const [billDate, setBillDate] = React.useState(toISO(new Date()));
  const [dueDate, setDueDate] = React.useState("");
  const [dueTouched, setDueTouched] = React.useState(false);
  const [termsId, setTermsId] = React.useState(preVendor?.termsId ?? "");
  const [memo, setMemo] = React.useState("");
  const [lines, setLines] = React.useState<ExpenseLine[]>([blankExpense()]);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState<AfterSave | null>(null);

  const [panel, setPanel] = React.useState<VendorPanelData | null>(null);
  const [panelLoading, setPanelLoading] = React.useState(false);

  const receipt = unbilledReceipts.find((r) => r.id === receiptId) ?? null;
  const vendor = vendors.find((v) => v.id === vendorId) ?? null;
  const isReceiptBill = receipt !== null;

  // Once a vendor is chosen, only their deliveries can be billed.
  const receiptChoices = vendorId
    ? unbilledReceipts.filter((r) => r.vendorId === vendorId)
    : unbilledReceipts;

  // The due date follows the bill date and terms until someone types one.
  React.useEffect(() => {
    if (dueTouched) return;
    const t = terms.find((x) => x.id === termsId);
    setDueDate(t ? addDays(billDate, t.netDays) : "");
  }, [billDate, termsId, terms, dueTouched]);

  // Vendor Details is read when the vendor is picked, not shipped for all.
  React.useEffect(() => {
    if (!vendorId) {
      setPanel(null);
      return;
    }
    let stale = false;
    setPanelLoading(true);
    getVendorPanel(vendorId)
      .then((data) => {
        if (!stale) setPanel(data);
      })
      .catch(() => {
        if (!stale) setPanel(null);
      })
      .finally(() => {
        if (!stale) setPanelLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [vendorId]);

  function chooseVendor(id: string) {
    setVendorId(id);
    const v = vendors.find((x) => x.id === id);
    if (v?.termsId) setTermsId(v.termsId);
    // A bill cannot settle another company's delivery.
    if (receipt && receipt.vendorId !== id) setReceiptId("");
  }

  function chooseReceipt(id: string) {
    setReceiptId(id);
    const r = unbilledReceipts.find((x) => x.id === id);
    if (r && r.vendorId !== vendorId) chooseVendorForReceipt(r.vendorId);
  }

  function chooseVendorForReceipt(id: string) {
    setVendorId(id);
    const v = vendors.find((x) => x.id === id);
    if (v?.termsId) setTermsId(v.termsId);
  }

  function patchLine(index: number, patch: Partial<ExpenseLine>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  const expenseTotal = sumMoney(
    lines.map((l) => extend(asNumber(l.quantity) || 1, asNumber(l.unitCost))),
  );
  const total = receipt ? receipt.total : round2(expenseTotal);

  async function submit(after: AfterSave) {
    setError(null);

    if (!vendorId) {
      setError("Select a vendor.");
      return;
    }
    if (!billNo.trim()) {
      setError("Enter the vendor's invoice number.");
      return;
    }

    setSubmitting(after);
    try {
      const result = await createBill({
        vendorId,
        billNo: billNo.trim(),
        billDate,
        dueDate: dueDate || null,
        termsId: termsId || null,
        memo: memo || null,
        receiptId: receipt ? receipt.id : null,
        lines: receipt
          ? []
          : lines
              .filter((l) => l.description.trim() || asNumber(l.unitCost) !== 0)
              .map((l, index) => ({
                key: l.key,
                lineNo: index + 1,
                accountId: l.accountId || null,
                description: l.description.trim(),
                quantity: asNumber(l.quantity) || 1,
                unitCost: asNumber(l.unitCost),
              })),
      });

      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(
        after === "pay"
          ? "/dashboard/bills?filter=unpaid"
          : after === "cheque"
            ? "/dashboard/cheques/new"
            : "/dashboard/bills",
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The bill could not be saved.");
    } finally {
      setSubmitting(null);
    }
  }

  const busy = submitting !== null;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
      <div className="rounded-qb-lg border border-qb-border bg-white shadow-qb-btn">
        {/* ── Bill Entry ─────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-3 px-5 pt-4">
          <div className="flex items-center gap-3">
            <h2 className="text-[22px] font-bold text-qb-ink">Bill Entry</h2>
            <span className="rounded-full bg-qb-gridSelect px-3 py-[2px] text-[14px] font-semibold text-qb-blueDark">
              Bill
            </span>
          </div>
          <div className="flex overflow-hidden rounded-qb border border-qb-field text-[15px] font-semibold">
            <span className="flex h-[38px] w-[92px] items-center justify-center bg-qb-blueDark text-white">
              Bill
            </span>
            {canCredit ? (
              <Link
                href={"/dashboard/vendor-credits/new" + (vendorId ? "?vendor=" + vendorId : "")}
                className="flex h-[38px] w-[92px] items-center justify-center bg-white text-qb-ink hover:bg-qb-menuHover"
              >
                Credit
              </Link>
            ) : null}
          </div>
        </div>

        <div className="space-y-2 px-5 pt-3 empty:hidden">
          {error ? (
            <QbBanner variant="err" onDismiss={() => setError(null)}>
              {error}
            </QbBanner>
          ) : null}
          {receipt ? (
            <QbBanner variant="warn" title="This bill will not post to the ledger again">
              Receiving {receipt.receiptNo} already posted DR Inventory Asset / CR Accounts
              Payable. This bill records the vendor&rsquo;s invoice number and due date against
              that existing liability.
            </QbBanner>
          ) : null}
        </div>

        <div className="grid grid-cols-12 gap-x-5 gap-y-3 px-5 py-4">
          <div className="col-span-12 lg:col-span-4">
            <label className={LABEL} htmlFor="bill-vendor">
              Vendor
              <Req />
            </label>
            <div className="relative">
              <BillIcon
                name="user"
                size={18}
                className="pointer-events-none absolute left-3 top-[11px] text-qb-inkMuted"
              />
              <select
                id="bill-vendor"
                aria-label="Vendor"
                value={vendorId}
                onChange={(e) => chooseVendor(e.target.value)}
                className={CONTROL + " pl-10 font-semibold"}
              >
                <option value="">-- select vendor --</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.companyName}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="col-span-6 lg:col-span-2">
            <label className={LABEL} htmlFor="bill-no">
              Bill No.
              <Req />
            </label>
            <input
              id="bill-no"
              value={billNo}
              onChange={(e) => setBillNo(e.target.value)}
              className={CONTROL}
              placeholder="vendor's number"
              maxLength={60}
            />
          </div>
          <div className="col-span-6 lg:col-span-2">
            <label className={LABEL} htmlFor="bill-date">
              Bill Date
              <Req />
            </label>
            <input
              id="bill-date"
              type="date"
              value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
              className={CONTROL}
            />
          </div>
          <div className="col-span-6 lg:col-span-2">
            <label className={LABEL} htmlFor="bill-due">
              Due Date
            </label>
            <input
              id="bill-due"
              type="date"
              value={dueDate}
              onChange={(e) => {
                setDueTouched(true);
                setDueDate(e.target.value);
              }}
              className={CONTROL}
            />
          </div>
          <div className="col-span-6 lg:col-span-2">
            <label className={LABEL} htmlFor="bill-terms">
              Terms
            </label>
            <select
              id="bill-terms"
              aria-label="Terms"
              value={termsId}
              onChange={(e) => setTermsId(e.target.value)}
              className={CONTROL}
            >
              <option value="">-- none --</option>
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-12 lg:col-span-4">
            <div className="flex min-h-[76px] gap-3 rounded-qb border border-qb-border bg-qb-chromeAlt px-3 py-2 text-[14px] text-qb-ink">
              <BillIcon name="pin" size={18} className="mt-[2px] shrink-0 text-qb-inkMuted" />
              {vendor ? (
                <div className="min-w-0">
                  <div className="font-bold">{vendor.companyName}</div>
                  {vendor.address ? <div>{vendor.address}</div> : null}
                  <div className="truncate text-qb-inkMuted">
                    {[vendor.phone, vendor.email].filter(Boolean).join("  |  ") ||
                      "Vendor ID: " + vendor.vendorNo}
                  </div>
                </div>
              ) : (
                <div className="text-qb-inkMuted">The vendor&rsquo;s address appears here.</div>
              )}
            </div>
          </div>
          <div className="col-span-6 lg:col-span-2">
            <label className={LABEL} htmlFor="bill-po">
              Reference / PO No.
            </label>
            <div className="relative">
              <BillIcon
                name="search"
                size={16}
                className="pointer-events-none absolute left-3 top-[12px] text-qb-inkMuted"
              />
              <input
                id="bill-po"
                value={receipt?.poNumber ?? ""}
                readOnly
                placeholder="From receipt"
                className={CONTROL + " bg-qb-chromeAlt pl-9"}
              />
            </div>
          </div>
          <div className="col-span-6 lg:col-span-3">
            <label className={LABEL} htmlFor="bill-receipt">
              Receive / Bill Against
            </label>
            <select
              id="bill-receipt"
              aria-label="Receive / Bill Against"
              value={receiptId}
              onChange={(e) => chooseReceipt(e.target.value)}
              className={CONTROL}
            >
              <option value="">
                None (expense bill)
                {receiptChoices.length > 0 ? " (" + receiptChoices.length + " waiting)" : ""}
              </option>
              {receiptChoices.map((r) => (
                <option key={r.id} value={r.id}>
                  Receipt #{r.receiptNo} &middot; {r.vendorName} &middot; {r.poNumber} &middot; $
                  {formatMoney(r.total)} &middot; {r.receivedDate}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-12 lg:col-span-3">
            <label className={LABEL} htmlFor="bill-memo">
              Memo
            </label>
            <textarea
              id="bill-memo"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              maxLength={500}
              rows={2}
              className={CONTROL + " h-[52px] resize-y py-2 leading-5"}
            />
          </div>
        </div>

        {/* ── Bill Items ─────────────────────────────────────────────── */}
        <div className="border-t border-qb-line px-5 py-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-[19px] font-bold text-qb-ink">Bill Items</h3>
            {isReceiptBill ? (
              <span className="flex items-center gap-2 text-[14px] text-qb-inkMuted">
                <BillIcon name="lock" size={16} />
                Lines come from receipt {receipt.receiptNo} and cannot be changed here
              </span>
            ) : (
              <button
                type="button"
                className={BTN_PLAIN + " h-[38px] px-4"}
                onClick={() => setLines((prev) => [...prev, blankExpense()])}
              >
                <BillIcon name="tag" size={17} />
                Add Expense
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-qb border border-qb-border">
            <table className="w-full min-w-[820px] table-fixed text-[15px]">
              <thead>
                <tr className="border-b border-qb-border bg-qb-chromeAlt text-left font-semibold text-qb-ink">
                  <th className="w-[36px] px-3 py-[9px]">#</th>
                  <th className="w-[128px] px-2 py-[9px]">Item / Expense</th>
                  <th className="px-2 py-[9px]">Description</th>
                  <th className="w-[64px] px-2 py-[9px] text-right">Qty</th>
                  <th className="w-[58px] px-2 py-[9px]">U/M</th>
                  <th className="w-[100px] px-2 py-[9px] text-right">Cost</th>
                  <th className="w-[108px] px-2 py-[9px] text-right">Amount</th>
                  <th className="w-[190px] px-2 py-[9px]">Acct.</th>
                  <th className="w-[40px] px-2 py-[9px]">&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {receipt
                  ? receipt.lines.map((l, i) => (
                      <tr key={i} className="border-b border-qb-line last:border-b-0">
                        <td className="px-3 py-[9px] text-qb-inkMuted">{i + 1}</td>
                        <td className="px-2 py-[9px]">
                          <span className="flex items-center gap-2 font-semibold text-qb-blue">
                            <BillIcon name="box" size={17} className="shrink-0 text-qb-inkMuted" />
                            <span className="truncate">{l.sku ?? "ITEM"}</span>
                          </span>
                        </td>
                        <td className="truncate px-2 py-[9px]">{l.description}</td>
                        <td className="px-2 py-[9px] text-right tabular-nums">{l.quantity}</td>
                        <td className="px-2 py-[9px]">Each</td>
                        <td className="px-2 py-[9px] text-right tabular-nums">
                          ${formatMoney(l.unitCost)}
                        </td>
                        <td className="px-2 py-[9px] text-right tabular-nums">
                          ${formatMoney(l.amount)}
                        </td>
                        <td className="px-2 py-[9px]">Inventory (Parts)</td>
                        <td className="px-2 py-[9px]">&nbsp;</td>
                      </tr>
                    ))
                  : lines.map((line, index) => (
                      <tr key={line.key} className="border-b border-qb-line last:border-b-0">
                        <td className="px-3 text-qb-inkMuted">{index + 1}</td>
                        <td className="px-2">
                          <span className="flex items-center gap-2 font-semibold text-qb-blue">
                            <BillIcon name="tag" size={17} className="shrink-0 text-qb-inkMuted" />
                            EXPENSE
                          </span>
                        </td>
                        <td className="px-1">
                          <input
                            className={CELL}
                            value={line.description}
                            onChange={(e) => patchLine(index, { description: e.target.value })}
                            aria-label={"Description for line " + (index + 1)}
                          />
                        </td>
                        <td className="px-1">
                          <input
                            className={CELL + " text-right tabular-nums"}
                            type="number"
                            step="0.01"
                            value={line.quantity}
                            onChange={(e) => patchLine(index, { quantity: e.target.value })}
                            aria-label={"Quantity for line " + (index + 1)}
                          />
                        </td>
                        <td className="px-2">Each</td>
                        <td className="px-1">
                          <input
                            className={CELL + " text-right tabular-nums"}
                            type="number"
                            step="0.01"
                            value={line.unitCost}
                            onChange={(e) => patchLine(index, { unitCost: e.target.value })}
                            aria-label={"Amount for line " + (index + 1)}
                          />
                        </td>
                        <td className="px-2 text-right tabular-nums">
                          $
                          {formatMoney(
                            extend(asNumber(line.quantity) || 1, asNumber(line.unitCost)),
                          )}
                        </td>
                        <td className="px-1">
                          <select
                            className={CELL + " border-qb-field bg-white"}
                            value={line.accountId}
                            onChange={(e) => patchLine(index, { accountId: e.target.value })}
                            aria-label={"Expense account for line " + (index + 1)}
                          >
                            <option value="">-- account --</option>
                            {expenseAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.number} {a.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1 text-center">
                          <button
                            type="button"
                            aria-label={"Delete line " + (index + 1)}
                            title="Delete line"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-qb-inkMuted hover:bg-qb-errBg hover:text-qb-red"
                            onClick={() =>
                              setLines((prev) =>
                                prev.length === 1
                                  ? [blankExpense()]
                                  : prev.filter((_, i) => i !== index),
                              )
                            }
                          >
                            <BillIcon name="trash" size={17} />
                          </button>
                        </td>
                      </tr>
                    ))}
              </tbody>
              {isReceiptBill ? null : (
                <tfoot>
                  <tr className="border-t border-qb-line">
                    <td colSpan={9} className="px-3 py-[6px]">
                      <button
                        type="button"
                        className="flex items-center gap-2 text-[15px] text-qb-ink hover:text-qb-blue"
                        onClick={() => setLines((prev) => [...prev, blankExpense()])}
                      >
                        <BillIcon name="plus" size={16} />
                        Add another line
                      </button>
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="mt-4 flex justify-end">
            <dl className="w-[300px] text-[15px] text-qb-ink">
              <div className="flex justify-between py-1">
                <dt>Sub-Total</dt>
                <dd className="tabular-nums">${formatMoney(total)}</dd>
              </div>
              <div className="mt-1 flex items-baseline justify-between border-t border-qb-line pt-2">
                <dt className="text-[17px] font-bold">Total</dt>
                <dd className="text-[22px] font-bold tabular-nums">${formatMoney(total)}</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* ── Actions ────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-qb-lg border-t border-qb-border bg-qb-chromeAlt px-5 py-3">
          <button
            type="button"
            className={BTN_PLAIN}
            disabled={busy}
            onClick={() => router.push("/dashboard/bills")}
          >
            Cancel
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={BTN_BLUE}
              disabled={busy}
              onClick={() => void submit("list")}
            >
              {submitting === "list" ? "Saving..." : "Save Bill"}
            </button>
            {canPay ? (
              <button
                type="button"
                className={BTN_BLUE}
                disabled={busy}
                title="Save this bill, then go to Pay Bills"
                onClick={() => void submit("pay")}
              >
                <BillIcon name="card" size={18} />
                {submitting === "pay" ? "Saving..." : "Pay Bill"}
              </button>
            ) : null}
            {canCheque ? (
              <button
                type="button"
                className={BTN_PLAIN}
                disabled={busy}
                title="Save this bill, then write a cheque for it"
                onClick={() => void submit("cheque")}
              >
                <BillIcon name="printer" size={18} />
                {submitting === "cheque" ? "Saving..." : "Print Cheque"}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <VendorPanel data={panel} loading={panelLoading} canPay={canPay} />
    </div>
  );
}
