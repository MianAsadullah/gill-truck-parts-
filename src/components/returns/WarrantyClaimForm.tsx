"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  warrantyClaimSchema,
  type WarrantyClaimValues,
} from "@/lib/validation/credits";
import { createWarrantyClaim } from "@/server/actions/warranty";
import { formatMoney } from "@/lib/money";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbSelect,
  QbBanner,
  QbFieldset,
} from "@/components/qb/Ui";
import { IconSettings, IconDoc } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export interface ClaimableLine {
  id: string;
  lineNo: number;
  sku: string;
  description: string;
  quantity: number;
  rate: number;
  preferredVendorId: string | null;
  /** Claim number if this line is already under claim. */
  alreadyClaimed: string | null;
}

interface Props {
  vendors: { id: string; companyName: string }[];
  presetLineId: string | null;
  invoice: {
    id: string;
    invoiceNo: string;
    invoiceDate: string;
    customerName: string;
    lines: ClaimableLine[];
  } | null;
  recentInvoices: {
    id: string;
    invoiceNo: string;
    invoiceDate: string;
    customerName: string;
    total: number;
  }[];
}

export function WarrantyClaimForm({
  vendors,
  presetLineId,
  invoice,
  recentInvoices,
}: Props) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [saved, setSaved] = React.useState<{ id: string; no: string } | null>(null);

  const claimable = invoice?.lines.filter((l) => !l.alreadyClaimed) ?? [];
  const firstClaimable = presetLineId ?? claimable[0]?.id ?? "";

  const form = useForm<WarrantyClaimValues>({
    resolver: zodResolver(warrantyClaimSchema),
    mode: "onSubmit",
    defaultValues: {
      invoiceLineId: firstClaimable,
      serialNumber: null,
      failureDate: null,
      metersAtFailure: null,
      complaint: "",
      diagnosis: null,
      vendorId:
        invoice?.lines.find((l) => l.id === firstClaimable)?.preferredVendorId ?? null,
      vendorClaimRef: null,
      vendorCreditExpected: 0,
    },
  });
  const { register, handleSubmit, watch, setValue, formState } = form;
  const { errors } = formState;
  const selectedLineId = watch("invoiceLineId");
  const selected = invoice?.lines.find((l) => l.id === selectedLineId) ?? null;

  const submit = async (values: WarrantyClaimValues) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await createWarrantyClaim(values);
      if (!res.ok) {
        setError(res.error);
        if (res.fieldErrors) {
          for (const [path, message] of Object.entries(res.fieldErrors)) {
            form.setError(path as never, { type: "server", message });
          }
        }
        return;
      }
      setSaved({ id: res.data.claimId, no: res.data.claimNo });
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  /* ── pick an invoice first ─────────────────────────────────────── */

  if (!invoice) {
    return (
      <QbWindow
        icon={<IconSettings />}
        title="Raise a Warranty Claim"
        subtitle="— choose the sale the failed part came from"
        bodyClassName="bg-white"
      >
        <div className="p-3">
          <QbBanner variant="ok" title="Start from the sale">
            A claim is raised against the invoice line that sold the part.
            That link dates the warranty period and gives the supplier the
            paperwork they will ask for.
          </QbBanner>
        </div>
        <table className="qb-grid min-w-[1100px]">
          <thead>
            <tr>
              <th style={{ width: 180 }}>Invoice</th>
              <th style={{ width: 150 }}>Date</th>
              <th>Customer</th>
              <th style={{ width: 170 }} className="text-right">Total</th>
              <th style={{ width: 180 }}>&nbsp;</th>
            </tr>
          </thead>
          <tbody>
            {recentInvoices.map((i) => (
              <tr key={i.id}>
                <td className="font-qbMono">{i.invoiceNo}</td>
                <td className="font-qbMono">
                  {new Date(i.invoiceDate).toLocaleDateString("en-US")}
                </td>
                <td className="truncate">{i.customerName}</td>
                <td className="qb-grid-num">{formatMoney(i.total)}</td>
                <td className="text-right">
                  <a className="qb-btn qb-btn-sm" href={"/dashboard/warranty/new?invoice=" + i.id}>
                    <IconDoc /> Claim from this
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </QbWindow>
    );
  }

  /* ── done ──────────────────────────────────────────────────────── */

  if (saved) {
    return (
      <QbWindow icon={<IconSettings />} title="Warranty Claim">
        <div className="p-3">
          <div className="qb-field-card max-w-[720px] mx-auto text-center py-8 px-6">
            <div className="text-qb-xl font-bold">Claim {saved.no} raised</div>
            <p className="text-qb-md text-qb-inkMuted mt-2">
              It is open until a manager approves or denies it. Approving for
              credit raises the customer&apos;s credit memo automatically.
            </p>
            <div className="flex items-center justify-center gap-2 mt-6 flex-wrap">
              <QbButton
                variant="primary"
                onClick={() => router.push("/dashboard/warranty/" + saved.id)}
              >
                Open this claim
              </QbButton>
              <QbButton onClick={() => router.push("/dashboard/warranty")}>
                Warranty register
              </QbButton>
            </div>
          </div>
        </div>
      </QbWindow>
    );
  }

  /* ── the form ──────────────────────────────────────────────────── */

  return (
    <QbWindow
      icon={<IconSettings />}
      title="Raise a Warranty Claim"
      subtitle={"— " + invoice.invoiceNo + " · " + invoice.customerName}
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {error ? (
          <QbBanner variant="err" title="Could not raise this claim">
            {error}
          </QbBanner>
        ) : null}

        {claimable.length === 0 ? (
          <QbBanner variant="warn" title="Every part on this invoice is already claimed">
            A line can carry one live claim at a time — a second is how a
            part gets credited twice under warranty.
          </QbBanner>
        ) : null}

        <QbFieldset legend="Which part failed">
          <table className="qb-grid min-w-[1060px]">
            <thead>
              <tr>
                <th style={{ width: 70 }}>&nbsp;</th>
                <th style={{ width: 70 }}>Ln</th>
                <th style={{ width: 180 }}>Part</th>
                <th>Description</th>
                <th style={{ width: 110 }} className="text-right">Qty</th>
                <th style={{ width: 150 }} className="text-right">Sold at</th>
                <th style={{ width: 200 }}>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l) => (
                <tr
                  key={l.id}
                  className={cn(
                    l.alreadyClaimed && "text-qb-inkDisabled",
                    selectedLineId === l.id && "bg-qb-gridSelect",
                  )}
                >
                  <td className="text-center">
                    <input
                      type="radio"
                      value={l.id}
                      disabled={Boolean(l.alreadyClaimed)}
                      checked={selectedLineId === l.id}
                      onChange={() => {
                        setValue("invoiceLineId", l.id);
                        setValue("vendorId", l.preferredVendorId);
                      }}
                      aria-label={"Claim line " + l.lineNo + " " + l.sku}
                    />
                  </td>
                  <td className="text-qb-inkMuted">{l.lineNo}</td>
                  <td className="font-qbMono text-qb-xs">{l.sku}</td>
                  <td className="qb-cell-wrap">{l.description}</td>
                  <td className="qb-grid-num">{l.quantity}</td>
                  <td className="qb-grid-num">{formatMoney(l.rate)}</td>
                  <td className="text-qb-xs text-qb-inkMuted">
                    {l.alreadyClaimed ? "claimed on " + l.alreadyClaimed : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {errors.invoiceLineId ? (
            <div className="px-2 py-1 text-qb-xs text-qb-red">
              {errors.invoiceLineId.message}
            </div>
          ) : null}
        </QbFieldset>

        <div className="qb-field-card">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
            <QbField label="Serial number" htmlFor="serialNumber">
              <QbInput
                id="serialNumber"
                className="max-w-[300px] font-qbMono"
                placeholder="off the failed unit"
                {...register("serialNumber")}
              />
            </QbField>
            <QbField label="Failed on" htmlFor="failureDate">
              <QbInput
                id="failureDate"
                type="date"
                className="max-w-[220px]"
                {...register("failureDate")}
              />
            </QbField>
            <QbField label="Miles / hours" htmlFor="metersAtFailure">
              <QbInput
                id="metersAtFailure"
                className="max-w-[220px] font-qbMono"
                placeholder="e.g. 412,330 mi"
                {...register("metersAtFailure")}
              />
            </QbField>
            <QbField label="Supplier" htmlFor="vendorId">
              <QbSelect id="vendorId" {...register("vendorId")} className="max-w-[360px]">
                <option value="">-- none --</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>{v.companyName}</option>
                ))}
              </QbSelect>
            </QbField>
          </div>

          <div className="border-t border-qb-line mt-2 pt-2 space-y-1">
            <QbField label="Complaint" htmlFor="complaint" labelWidth={168} required>
              <QbInput
                id="complaint"
                className="max-w-[640px]"
                placeholder="What the customer reports — a supplier will ask"
                {...register("complaint")}
              />
            </QbField>
            {errors.complaint ? (
              <div className="pl-[168px] text-qb-xs text-qb-red">
                {errors.complaint.message}
              </div>
            ) : null}

            <QbField label="Diagnosis" htmlFor="diagnosis" labelWidth={168}>
              <QbInput
                id="diagnosis"
                className="max-w-[640px]"
                placeholder="What the shop found"
                {...register("diagnosis")}
              />
            </QbField>

            <QbField label="Supplier claim ref" htmlFor="vendorClaimRef" labelWidth={168}>
              <QbInput
                id="vendorClaimRef"
                className="max-w-[300px] font-qbMono"
                placeholder="their RA / claim number"
                {...register("vendorClaimRef")}
              />
            </QbField>

            <QbField label="Expect back" htmlFor="vendorCreditExpected" labelWidth={168}>
              <QbInput
                id="vendorCreditExpected"
                type="number"
                step="0.01"
                className="max-w-[200px] text-right font-qbMono"
                {...register("vendorCreditExpected", {
                  setValueAs: (v) => (v === "" ? 0 : Number(v)),
                })}
              />
              <span className="text-qb-xs text-qb-inkMuted ml-3">
                recorded, not posted — a supplier&apos;s promise is not money
              </span>
            </QbField>
          </div>
        </div>

        {selected ? (
          <QbBanner variant="ok" title="What approving this will do">
            Approving for credit raises a credit memo for{" "}
            {formatMoney(selected.quantity * selected.rate)} against{" "}
            {invoice.invoiceNo}. The failed part is scrapped by default, so
            its cost stays expensed rather than going back into inventory.
          </QbBanner>
        ) : null}
      </div>

      <div className="sticky bottom-0 bg-white border-t border-qb-line px-3 py-2 flex items-center gap-2">
        <QbButton type="button" onClick={() => router.push("/dashboard/warranty")}>
          Cancel
        </QbButton>
        <div className="ml-auto">
          <QbButton
            type="button"
            variant="primary"
            disabled={submitting || claimable.length === 0}
            onClick={handleSubmit(submit)}
          >
            {submitting ? "Raising…" : "Raise claim"}
          </QbButton>
        </div>
      </div>
    </QbWindow>
  );
}
