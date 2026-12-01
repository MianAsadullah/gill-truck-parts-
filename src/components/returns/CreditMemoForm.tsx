"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  creditMemoFormSchema,
  creditReasons,
  type CreditMemoFormValues,
} from "@/lib/validation/credits";
import { saveCreditMemo } from "@/server/actions/credits";
import { computeCreditTotals, creditLineAmount } from "@/lib/credit-math";
import { formatMoney, num } from "@/lib/money";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbSelect,
  QbCheckbox,
  QbBanner,
  QbFieldset,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import {
  IconReceive,
  IconPlusCircle,
  IconTrash,
  IconLayers,
  IconDoc,
  IconTile,
} from "@/components/qb/icons";
import { cn } from "@/lib/cn";

/* ══════════════════════════════════════════════════════════════ types ═══ */

export interface CustomerOption {
  id: string;
  customerNo: string;
  companyName: string;
}
export interface TaxCodeOption {
  id: string;
  code: string;
  name: string;
  rate: number;
}
export interface RecentInvoice {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  total: number;
  balanceDue: number;
}
export interface SourceInvoiceLine {
  id: string;
  lineNo: number;
  productId: string | null;
  isManual: boolean;
  itemType: string;
  sku: string | null;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  rate: number;
  isTaxable: boolean;
  isCoreCharge: boolean;
  unitCost: number;
}
export interface SourceInvoice {
  id: string;
  invoiceNo: string;
  customerId: string;
  customerName: string;
  taxCodeId: string | null;
  taxRate: number;
  lines: SourceInvoiceLine[];
}
export interface OpenCore {
  id: string;
  productId: string;
  sku: string;
  description: string;
  invoiceNo: string;
  unitCharge: number;
  unitsOutstanding: number;
}

interface Props {
  canPost: boolean;
  canSeeCost: boolean;
  customers: CustomerOption[];
  taxCodes: TaxCodeOption[];
  presetCustomerId: string | null;
  recentInvoices: RecentInvoice[];
  sourceInvoice: SourceInvoice | null;
  openCores: OpenCore[];
  presetCoreId: string | null;
}

const REASON_LABEL: Record<string, string> = {
  RETURN: "Part returned",
  CORE_RETURN: "Core returned",
  WARRANTY: "Warranty failure",
  PRICE_ADJUSTMENT: "Price adjustment",
  BILLING_ERROR: "Billing error",
  GOODWILL: "Goodwill",
  OTHER: "Other",
};

function todayISO(): string {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/* ══════════════════════════════════════════════════════════════ form ═══ */

export function CreditMemoForm(props: Props) {
  const {
    canPost,
    canSeeCost,
    customers,
    taxCodes,
    presetCustomerId,
    recentInvoices,
    sourceInvoice,
    openCores,
    presetCoreId,
  } = props;

  const router = useRouter();
  const [banner, setBanner] = React.useState<
    { variant: "err" | "warn" | "ok"; title: string; body?: string } | null
  >(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState<"INVOICE" | "CORE" | null>(null);
  const [saved, setSaved] = React.useState<{
    id: string;
    no: string;
    total: number;
    posted: boolean;
  } | null>(null);

  const preset = presetCoreId
    ? openCores.find((c) => c.id === presetCoreId) ?? null
    : null;

  const form = useForm<CreditMemoFormValues>({
    resolver: zodResolver(creditMemoFormSchema),
    mode: "onSubmit",
    defaultValues: {
      customerId: presetCustomerId ?? "",
      invoiceId: sourceInvoice?.id ?? null,
      creditDate: todayISO(),
      reason: preset ? "CORE_RETURN" : sourceInvoice ? "RETURN" : "GOODWILL",
      memo: null,
      taxCodeId: sourceInvoice?.taxCodeId ?? null,
      taxRate: sourceInvoice?.taxRate ?? 0,
      lines: preset
        ? [coreLine(preset, preset.unitsOutstanding)]
        : sourceInvoice
          ? sourceInvoice.lines
              .filter((l) => !l.isCoreCharge)
              .map((l) => invoiceLineToCredit(l))
          : [],
    },
  });

  const { control, register, handleSubmit, setValue, formState } = form;
  const { errors } = formState;
  const lineArray = useFieldArray({ control, name: "lines" });

  // `useWatch`, not `watch`: with a field array the latter does not
  // re-render on a nested edit, which silently stales the totals.
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const customerId = useWatch({ control, name: "customerId" });
  const taxRate = useWatch({ control, name: "taxRate" });
  const reason = useWatch({ control, name: "reason" });

  const totals = React.useMemo(
    () =>
      computeCreditTotals(
        lines.map((l) => ({
          itemType: l.itemType,
          quantity: num(l.quantity),
          rate: num(l.rate),
          isTaxable: l.isTaxable,
          restock: l.restock,
          unitCost: num(l.unitCost),
          isCoreReturn: Boolean(l.coreDepositId),
        })),
        num(taxRate),
      ),
    [lines, taxRate],
  );

  const customerName =
    customers.find((c) => c.id === customerId)?.companyName ?? "";

  const scrappedCount = lines.filter(
    (l) => l.itemType === "INVENTORY" && !l.restock,
  ).length;

  /* ── submit ────────────────────────────────────────────────────────── */

  const submit = async (values: CreditMemoFormValues, post: boolean) => {
    setSubmitting(true);
    setBanner(null);
    try {
      const res = await saveCreditMemo(values, { post });
      if (!res.ok) {
        setBanner({
          variant: "err",
          title: "Could not save this credit",
          body: res.error,
        });
        if (res.fieldErrors) {
          for (const [path, message] of Object.entries(res.fieldErrors)) {
            form.setError(path as never, { type: "server", message });
          }
        }
        return;
      }
      setSaved({
        id: res.data.creditMemoId,
        no: res.data.creditMemoNo,
        total: res.data.total,
        posted: res.data.posted,
      });
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  /* ── done ──────────────────────────────────────────────────────────── */

  if (saved) {
    return (
      <QbWindow icon={<IconReceive />} title="Credit Memo">
        <div className="p-3">
          <div className="qb-field-card max-w-[760px] mx-auto text-center py-8 px-6">
            <div className="text-qb-xl font-bold">
              {saved.posted ? "Credit " + saved.no + " posted" : "Draft " + saved.no + " saved"}
            </div>
            <p className="text-qb-md text-qb-inkMuted mt-2">
              {formatMoney(saved.total)} to {customerName}.{" "}
              {saved.posted
                ? "The customer owes that much less, and any restocked parts are back on the shelf."
                : "Nothing has been posted — a manager still has to approve it."}
            </p>
            <div className="flex items-center justify-center gap-2 mt-6 flex-wrap">
              <QbButton
                variant="primary"
                onClick={() => router.push("/dashboard/credit-memos/" + saved.id)}
              >
                Open this credit
              </QbButton>
              <QbButton onClick={() => router.push("/dashboard/credit-memos")}>
                Credit register
              </QbButton>
              <QbButton
                onClick={() => {
                  setSaved(null);
                  form.reset();
                }}
              >
                Raise another
              </QbButton>
            </div>
          </div>
        </div>
      </QbWindow>
    );
  }

  /* ══════════════════════════════════════════════════════════ render ═══ */

  return (
    <QbWindow
      icon={<IconReceive />}
      title="Credit Memo"
      subtitle="— return a part, refund a core, or adjust a bill"
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {banner ? (
          <QbBanner variant={banner.variant} title={banner.title}>
            {banner.body}
          </QbBanner>
        ) : null}

        {!canPost ? (
          <QbBanner variant="warn" title="You can write this up but not approve it">
            Saving leaves a draft. Posting it — which is what actually reduces
            what the customer owes — needs a manager, the same separation the
            price-override flow uses.
          </QbBanner>
        ) : null}

        {/* ── header ─────────────────────────────────────────────────── */}
        <div className="qb-field-card">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
            <QbField label="Customer" htmlFor="customerId" required>
              <QbSelect
                id="customerId"
                {...register("customerId")}
                className="max-w-[420px]"
              >
                <option value="">-- select customer --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName}
                  </option>
                ))}
              </QbSelect>
            </QbField>

            <QbField label="Credit date" htmlFor="creditDate" required>
              <QbInput
                id="creditDate"
                type="date"
                className="max-w-[220px]"
                {...register("creditDate")}
              />
            </QbField>

            <QbField label="Reason" htmlFor="reason" required>
              <QbSelect id="reason" {...register("reason")} className="max-w-[300px]">
                {creditReasons.map((r) => (
                  <option key={r} value={r}>
                    {REASON_LABEL[r]}
                  </option>
                ))}
              </QbSelect>
            </QbField>

            <QbField label="Sales tax" htmlFor="taxCodeId">
              <QbSelect
                id="taxCodeId"
                className="max-w-[300px]"
                {...register("taxCodeId", {
                  onChange: (e) => {
                    const code = taxCodes.find((t) => t.id === e.target.value);
                    setValue("taxRate", code?.rate ?? 0);
                  },
                })}
              >
                <option value="">-- none --</option>
                {taxCodes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} ({(t.rate * 100).toFixed(3)}%)
                  </option>
                ))}
              </QbSelect>
            </QbField>
          </div>

          {errors.customerId ? (
            <div className="px-2 pb-2 text-qb-xs text-qb-red">
              {errors.customerId.message}
            </div>
          ) : null}

          <div className="border-t border-qb-line mt-2 pt-2">
            <QbField label="Memo" htmlFor="memo" labelWidth={168}>
              <QbInput
                id="memo"
                className="max-w-[560px]"
                placeholder="prints on the credit memo"
                {...register("memo")}
              />
            </QbField>
          </div>
        </div>

        {/* ── lines ──────────────────────────────────────────────────── */}
        <QbFieldset legend="What is being credited">
          <div className="px-2 pt-2 pb-1 flex items-center gap-2 flex-wrap">
            <QbButton
              type="button"
              size="sm"
              disabled={!customerId}
              onClick={() => setPickerOpen("INVOICE")}
              title={customerId ? undefined : "Choose a customer first"}
            >
              <IconDoc /> Pull from an invoice
            </QbButton>
            <QbButton
              type="button"
              size="sm"
              disabled={openCores.length === 0}
              onClick={() => setPickerOpen("CORE")}
              title={
                openCores.length === 0
                  ? "This customer has no outstanding cores"
                  : undefined
              }
            >
              <IconLayers /> Return a core
            </QbButton>
            <QbButton
              type="button"
              size="sm"
              onClick={() =>
                lineArray.append({
                  productId: null,
                  isManual: true,
                  itemType: "SERVICE",
                  sku: null,
                  description: "",
                  quantity: 1,
                  unitOfMeasure: "EA",
                  rate: 0,
                  isTaxable: false,
                  restock: false,
                  unitCost: 0,
                  originalInvoiceLineId: null,
                  coreDepositId: null,
                })
              }
            >
              <IconPlusCircle /> Add a line
            </QbButton>

            <span className="text-qb-xs text-qb-inkMuted">
              Untick <strong>Restock</strong> for a part that is scrapped — it
              still credits the customer but does not go back on the shelf.
            </span>
          </div>

          <table className="qb-grid min-w-[1420px]">
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th style={{ width: 170 }}>Item</th>
                <th>Description</th>
                <th style={{ width: 120 }} className="text-right">
                  Qty
                </th>
                <th style={{ width: 140 }} className="text-right">
                  Rate
                </th>
                <th style={{ width: 150 }} className="text-right">
                  Amount
                </th>
                <th style={{ width: 110 }} className="text-center">
                  Taxable
                </th>
                <th style={{ width: 120 }} className="text-center">
                  Restock
                </th>
                {canSeeCost ? (
                  <th style={{ width: 140 }} className="text-right">
                    Cost back
                  </th>
                ) : null}
                <th style={{ width: 56 }} />
              </tr>
            </thead>
            <tbody>
              {lineArray.fields.length === 0 ? (
                <tr>
                  <td colSpan={canSeeCost ? 10 : 9} className="text-center text-qb-inkMuted py-6">
                    Nothing to credit yet. Pull the lines from the original
                    invoice, return a core, or add a line by hand.
                  </td>
                </tr>
              ) : (
                lineArray.fields.map((field, i) => {
                  const line = lines[i];
                  const isCore = Boolean(line?.coreDepositId);
                  const isStock = line?.itemType === "INVENTORY";
                  return (
                    <tr key={field.id} className={cn(isCore && "bg-qb-okBg/40")}>
                      <td className="text-qb-inkMuted">{i + 1}</td>
                      <td className="font-qbMono text-qb-xs">
                        {isCore ? "CORE" : (line?.sku ?? "—")}
                      </td>
                      <td>
                        <QbInput
                          className="w-full"
                          readOnly={isCore}
                          {...register(`lines.${i}.description` as const)}
                          aria-label={"Line " + (i + 1) + " description"}
                        />
                      </td>
                      <td>
                        <QbInput
                          type="number"
                          step="0.01"
                          className="w-full text-right font-qbMono"
                          {...register(`lines.${i}.quantity` as const, {
                            setValueAs: (v) => (v === "" ? 0 : Number(v)),
                          })}
                          aria-label={"Line " + (i + 1) + " quantity"}
                        />
                      </td>
                      <td>
                        <QbInput
                          type="number"
                          step="0.01"
                          className="w-full text-right font-qbMono"
                          readOnly={isCore}
                          {...register(`lines.${i}.rate` as const, {
                            setValueAs: (v) => (v === "" ? 0 : Number(v)),
                          })}
                          aria-label={"Line " + (i + 1) + " rate"}
                        />
                      </td>
                      <td className="qb-grid-num font-bold">
                        {formatMoney(
                          creditLineAmount({
                            itemType: line?.itemType ?? "SERVICE",
                            quantity: line?.quantity,
                            rate: line?.rate,
                          }),
                        )}
                      </td>
                      <td className="text-center">
                        <QbCheckbox
                          {...register(`lines.${i}.isTaxable` as const)}
                          aria-label={"Line " + (i + 1) + " taxable"}
                        />
                      </td>
                      <td className="text-center">
                        {isStock ? (
                          <QbCheckbox
                            {...register(`lines.${i}.restock` as const)}
                            aria-label={"Line " + (i + 1) + " restock"}
                          />
                        ) : (
                          <span className="text-qb-xs text-qb-inkMuted">n/a</span>
                        )}
                      </td>
                      {canSeeCost ? (
                        <td className="qb-grid-num text-qb-inkMuted">
                          {isStock && line?.restock
                            ? formatMoney(num(line.quantity) * num(line.unitCost))
                            : "—"}
                        </td>
                      ) : null}
                      <td className="text-center">
                        <button
                          type="button"
                          className="qb-btn-icon text-qb-red"
                          onClick={() => lineArray.remove(i)}
                          aria-label={"Remove line " + (i + 1)}
                          title="Remove line"
                        >
                          <IconTrash />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {errors.lines?.message ? (
            <div className="px-2 py-1 text-qb-xs text-qb-red">
              {errors.lines.message}
            </div>
          ) : null}

          <div className="flex justify-end">
            <table className="qb-grid w-[460px]">
              <tbody>
                <tr>
                  <td>Subtotal</td>
                  <td className="qb-grid-num w-[170px]">
                    {formatMoney(totals.subtotal)}
                  </td>
                </tr>
                <tr>
                  <td>Sales tax</td>
                  <td className="qb-grid-num">{formatMoney(totals.taxTotal)}</td>
                </tr>
                {canSeeCost ? (
                  <tr className="text-qb-inkMuted">
                    <td>Cost returned to stock</td>
                    <td className="qb-grid-num">{formatMoney(totals.costTotal)}</td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot>
                <tr className="qb-total-row">
                  <td className="font-bold">Credit total</td>
                  <td className="qb-grid-num font-bold">
                    {formatMoney(totals.total)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {scrappedCount > 0 ? (
            <div className="px-2 pb-2">
              <QbBanner variant="warn" title={scrappedCount + " line(s) will NOT be restocked"}>
                The customer is credited, but those parts do not go back on
                the shelf and their cost stays expensed. That is right for a
                scrapped warranty failure and wrong for a saleable return.
              </QbBanner>
            </div>
          ) : null}
        </QbFieldset>
      </div>

      {/* ── action bar ───────────────────────────────────────────────── */}
      <div className="sticky bottom-0 bg-white border-t border-qb-line px-3 py-2 flex items-center gap-2">
        <QbButton type="button" onClick={() => router.push("/dashboard/credit-memos")}>
          Cancel
        </QbButton>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-qb-xs text-qb-inkMuted mr-2">
            {lineArray.fields.length} line
            {lineArray.fields.length === 1 ? "" : "s"} ·{" "}
            <strong className="text-qb-ink font-qbMono">
              {formatMoney(totals.total)}
            </strong>
          </span>
          <QbButton
            type="button"
            disabled={submitting}
            onClick={handleSubmit((v) => submit(v, false))}
          >
            Save as draft
          </QbButton>
          <QbButton
            type="button"
            variant="primary"
            disabled={submitting || !canPost || totals.total <= 0}
            onClick={handleSubmit((v) => submit(v, true))}
            title={canPost ? undefined : "You cannot approve a credit"}
          >
            {submitting ? "Posting…" : "Post credit"}
          </QbButton>
        </div>
      </div>

      {/* ── pickers ──────────────────────────────────────────────────── */}
      <QbModal
        open={pickerOpen === "INVOICE"}
        title="Credit against which sale?"
        onClose={() => setPickerOpen(null)}
        width={940}
      >
        {recentInvoices.length === 0 ? (
          <QbBanner variant="warn" title="No invoices">
            This customer has no invoices to credit against.
          </QbBanner>
        ) : (
          <table className="qb-grid">
            <thead>
              <tr>
                <th style={{ width: 180 }}>Invoice</th>
                <th style={{ width: 150 }}>Date</th>
                <th style={{ width: 170 }} className="text-right">
                  Total
                </th>
                <th style={{ width: 170 }} className="text-right">
                  Outstanding
                </th>
                <th>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {recentInvoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="font-qbMono">{inv.invoiceNo}</td>
                  <td className="font-qbMono">
                    {new Date(inv.invoiceDate).toLocaleDateString("en-US")}
                  </td>
                  <td className="qb-grid-num">{formatMoney(inv.total)}</td>
                  <td className="qb-grid-num">{formatMoney(inv.balanceDue)}</td>
                  <td className="text-right">
                    <a
                      className="qb-btn qb-btn-sm"
                      href={"/dashboard/credit-memos/new?invoice=" + inv.id}
                    >
                      Pull its lines
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QbModal>

      <QbModal
        open={pickerOpen === "CORE"}
        title="Which core came back?"
        onClose={() => setPickerOpen(null)}
        width={940}
      >
        {openCores.length === 0 ? (
          <QbBanner variant="ok" title="Nothing outstanding">
            This customer has no cores out.
          </QbBanner>
        ) : (
          <table className="qb-grid">
            <thead>
              <tr>
                <th style={{ width: 190 }}>Part</th>
                <th>Description</th>
                <th style={{ width: 160 }}>From invoice</th>
                <th style={{ width: 130 }} className="text-right">
                  Still out
                </th>
                <th style={{ width: 150 }} className="text-right">
                  Each
                </th>
                <th style={{ width: 150 }}>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {openCores.map((c) => {
                const already = lines.some((l) => l.coreDepositId === c.id);
                return (
                  <tr key={c.id}>
                    <td className="font-qbMono">{c.sku}</td>
                    <td className="truncate" title={c.description}>
                      {c.description}
                    </td>
                    <td className="font-qbMono text-qb-xs">{c.invoiceNo}</td>
                    <td className="qb-grid-num font-bold">{c.unitsOutstanding}</td>
                    <td className="qb-grid-num">{formatMoney(c.unitCharge)}</td>
                    <td className="text-right">
                      <QbButton
                        size="sm"
                        disabled={already}
                        onClick={() => {
                          lineArray.append(coreLine(c, c.unitsOutstanding));
                          setValue("reason", "CORE_RETURN");
                          setPickerOpen(null);
                        }}
                      >
                        {already ? "added" : "Add"}
                      </QbButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </QbModal>
    </QbWindow>
  );
}

/* ══════════════════════════════════════════════════════════ helpers ═══ */

function coreLine(core: OpenCore, qty: number) {
  return {
    productId: null,
    isManual: true,
    itemType: "OTHER_CHARGE" as const,
    sku: null,
    description: "Core returned — " + core.sku + " (" + core.invoiceNo + ")",
    quantity: qty,
    unitOfMeasure: "EA",
    rate: core.unitCharge,
    // The deposit was not taxed when charged, so it is not taxed back.
    isTaxable: false,
    restock: false,
    unitCost: 0,
    originalInvoiceLineId: null,
    coreDepositId: core.id,
  };
}

function invoiceLineToCredit(l: SourceInvoiceLine) {
  const isStock = l.itemType === "INVENTORY";
  return {
    productId: l.productId,
    isManual: l.isManual,
    itemType: l.itemType as "INVENTORY" | "NON_INVENTORY" | "SERVICE" | "OTHER_CHARGE",
    sku: l.sku,
    description: l.description,
    quantity: l.quantity,
    unitOfMeasure: l.unitOfMeasure,
    // Credited at what it was sold for, not at today's list price. This is
    // the whole reason returns are pulled from the invoice rather than
    // typed: a part sold at a discount must come back at that discount.
    rate: l.rate,
    isTaxable: l.isTaxable,
    restock: isStock,
    unitCost: l.unitCost,
    originalInvoiceLineId: l.id,
    coreDepositId: null,
  };
}
