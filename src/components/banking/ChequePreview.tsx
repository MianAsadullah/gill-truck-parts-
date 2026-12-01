/**
 * The cheque itself, as it will be printed.
 *
 * One component serves both the live preview beside the form and the actual
 * print page, because a preview that is drawn by different code from the
 * thing it previews is a preview you cannot trust. The print route renders
 * this at real stationery dimensions; the form renders it scaled down.
 *
 * The signature area is deliberately left blank — cheques are signed by
 * hand after printing, and a system that could place a signature image is a
 * system that can issue a signed cheque without a person present.
 */

import * as React from "react";
import { formatMoney, num, type Numeric } from "@/lib/money";
import { wordsFillRule } from "@/lib/amount-in-words";

export interface ChequePreviewLine {
  lineDate: Date | string;
  description: string;
  amount: Numeric;
  tax: Numeric;
  total: Numeric;
}

export interface ChequePreviewData {
  chequeNumber: number | null;
  payeeName: string;
  paymentDate: Date | string | null;
  amount: number;
  amountInWords: string;
  memo: string | null;
  currency: string;

  companyName: string;
  companyAddress: string | null;

  bankName: string | null;
  bankAddress: string | null;
  routingNumber: string | null;
  accountNumber: string | null;

  lines: ChequePreviewLine[];
  /** "CHEQUE_STUB" draws the voucher; "CHEQUE_ONLY" omits it. */
  layout: string;
  status?: string;
}

function formatDate(value: Date | string | null): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value + "T00:00:00") : value;
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

function formatShortDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value + "T00:00:00") : value;
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

/**
 * The MICR line. Printed in a monospace face as a visual stand-in for the
 * E-13B font real cheque stock uses; the symbols are the conventional
 * transit/on-us delimiters.
 */
function MicrLine({
  chequeNumber,
  routingNumber,
  accountNumber,
}: {
  chequeNumber: number | null;
  routingNumber: string | null;
  accountNumber: string | null;
}) {
  if (!routingNumber && !accountNumber) return null;
  const num6 = chequeNumber === null ? "------" : String(chequeNumber).padStart(6, "0");
  return (
    <div className="font-qbMono text-qb-md tracking-[0.18em] text-qb-ink flex gap-8 pt-1">
      <span>{"⑆" + num6 + "⑆"}</span>
      {routingNumber ? <span>{"⑈" + routingNumber + "⑈"}</span> : null}
      {accountNumber ? <span>{accountNumber + "⑆"}</span> : null}
    </div>
  );
}

export function ChequePreview({
  data,
  /** Print mode drops the rounded card chrome and uses page-black borders. */
  print = false,
}: {
  data: ChequePreviewData;
  print?: boolean;
}) {
  const showStub = data.layout !== "CHEQUE_ONLY";
  const words = data.amountInWords;

  return (
    <div className={print ? "text-black" : ""}>
      {/* ───────────────────────────────── the cheque ─────────────────── */}
      <div
        className={
          "relative bg-white px-6 py-5 " +
          (print
            ? "border border-black"
            : "border border-qb-line rounded-qb-lg shadow-qb-card")
        }
      >
        {/* Perforation hint, screen only — it marks where the stock tears. */}
        {!print ? (
          <div
            className="absolute inset-x-0 top-0 h-[6px] rounded-t-qb-lg bg-[repeating-linear-gradient(90deg,#1D4ED8_0,#1D4ED8_6px,transparent_6px,transparent_12px)] opacity-70"
            aria-hidden="true"
          />
        ) : null}

        {data.status === "VOID" ? (
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            aria-hidden="true"
          >
            <span className="text-[64px] font-bold tracking-[0.3em] text-qb-red/25 rotate-[-14deg]">
              VOID
            </span>
          </div>
        ) : null}

        {/* Header: drawer, bank, number */}
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <div className="text-qb-lg font-bold leading-tight">{data.companyName}</div>
            {data.companyAddress ? (
              <div className="text-qb-xs text-qb-inkMuted leading-snug whitespace-pre-line">
                {data.companyAddress}
              </div>
            ) : null}
          </div>

          <div className="text-right shrink-0">
            {data.bankName ? (
              <div className="text-qb font-bold leading-tight">{data.bankName}</div>
            ) : null}
            {data.bankAddress ? (
              <div className="text-qb-xs text-qb-inkMuted leading-snug whitespace-pre-line">
                {data.bankAddress}
              </div>
            ) : null}
          </div>

          <div className="shrink-0 text-right">
            <div className="font-qbMono text-qb-2xl font-bold leading-none">
              {data.chequeNumber === null ? "——" : data.chequeNumber}
            </div>
          </div>
        </div>

        {/* Date */}
        <div className="flex justify-end items-end gap-2 mt-5">
          <span className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">
            Date
          </span>
          <span className="min-w-[170px] border-b border-qb-ink text-center font-qbMono text-qb-md pb-[2px]">
            {formatDate(data.paymentDate)}
          </span>
        </div>

        {/* Pay to the order of + numeric box */}
        <div className="flex items-end gap-3 mt-4">
          <span className="text-qb-xs uppercase tracking-wide text-qb-inkMuted whitespace-pre-line leading-[13px] w-[64px] shrink-0">
            {"Pay to the\norder of"}
          </span>
          <span className="flex-1 min-w-0 border-b border-qb-ink text-qb-lg font-bold truncate pb-[2px]">
            {data.payeeName || " "}
          </span>
          <span className="text-qb-lg font-bold shrink-0">$</span>
          <span className="w-[170px] shrink-0 border border-qb-ink rounded-[3px] px-2 py-1 text-right font-qbMono text-qb-lg font-bold">
            {formatMoney(data.amount)}
          </span>
        </div>

        {/* Amount in words */}
        <div className="flex items-end gap-3 mt-4">
          <span className="flex-1 min-w-0 border-b border-qb-ink text-qb pb-[2px] truncate">
            {words}
            <span className="text-qb-inkMuted">{wordsFillRule(words)}</span>
          </span>
          <span className="text-qb-xs uppercase tracking-wide text-qb-inkMuted shrink-0">
            {data.currency === "USD" ? "Dollars" : data.currency}
          </span>
        </div>

        {/* Memo + signature. The signature rule is always blank. */}
        <div className="flex items-end gap-8 mt-7">
          <div className="flex-1 min-w-0 flex items-end gap-2">
            <span className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">
              Memo
            </span>
            <span className="flex-1 min-w-0 border-b border-qb-ink text-qb-xs truncate pb-[2px]">
              {data.memo ?? " "}
            </span>
          </div>
          <div className="w-[260px] shrink-0 flex items-end gap-2">
            <span className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">
              Per
            </span>
            {/* Intentionally empty: signed by hand after printing. */}
            <span className="flex-1 border-b border-qb-ink h-[20px]" />
          </div>
        </div>

        <MicrLine
          chequeNumber={data.chequeNumber}
          routingNumber={data.routingNumber}
          accountNumber={data.accountNumber}
        />
      </div>

      {/* ───────────────────────────────── the stub ───────────────────── */}
      {showStub ? (
        <div
          className={
            "bg-white mt-3 " +
            (print
              ? "border border-black"
              : "border border-qb-line rounded-qb-lg shadow-qb-card overflow-hidden")
          }
        >
          <div className="flex items-center justify-between px-4 pt-3 pb-2">
            <div className="text-qb-md font-bold">{data.companyName}</div>
            <div className="font-qbMono text-qb-md font-bold">
              {data.chequeNumber === null ? "——" : data.chequeNumber}
            </div>
          </div>

          <table className="qb-grid qb-grid-static">
            <thead>
              <tr>
                <th style={{ width: 150 }}>Date</th>
                <th>Description</th>
                <th style={{ width: 132 }} className="text-right">
                  Amount
                </th>
                <th style={{ width: 110 }} className="text-right">
                  Tax
                </th>
                <th style={{ width: 132 }} className="text-right">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {data.lines.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center text-qb-inkMuted py-4">
                    Add payment details to fill the stub.
                  </td>
                </tr>
              ) : (
                data.lines.map((line, i) => (
                  <tr key={i}>
                    <td className="font-qbMono">{formatShortDate(line.lineDate)}</td>
                    {/* Wraps rather than truncates: the voucher is the
                        payee's record of what the cheque covered, and a
                        clipped bill or payroll reference defeats that. */}
                    <td className="qb-cell-wrap">{line.description}</td>
                    <td className="qb-grid-num">{formatMoney(line.amount)}</td>
                    <td className="qb-grid-num">{formatMoney(line.tax)}</td>
                    <td className="qb-grid-num">{formatMoney(line.total)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <div className="qb-total-row flex items-center justify-between px-4 py-3">
            <span className="font-bold">
              Cheque Total ({data.currency})
            </span>
            <span className="font-qbMono text-qb-lg font-bold">
              {formatMoney(data.amount)}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Totals strip used by the form; kept here so rounding lives in one place. */
export function chequePreviewTotal(lines: ChequePreviewLine[]): number {
  return lines.reduce((sum, l) => sum + num(l.total), 0);
}
