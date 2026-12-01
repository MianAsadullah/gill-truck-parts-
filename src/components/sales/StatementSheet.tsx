import { formatMoney, formatAccounting } from "@/lib/money";
import { isoDay } from "@/lib/period";
import { agedRows, type AgedSummary, type Statement } from "@/lib/statement";

/**
 * One customer statement, as a letter-size sheet.
 *
 * Used on screen and in the print run, so there is one layout rather than
 * a screen version and a paper version that drift apart — the paper one
 * being the version that gets posted to a customer.
 *
 * Carries NO cost or margin figures. That is not an oversight to be fixed
 * later: this document leaves the building, and cost has no business in
 * anything that does.
 */

export interface CompanyHeader {
  legalName: string;
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  phone: string | null;
  email: string | null;
}

export function StatementSheet({
  company,
  customerName,
  accountNo,
  from,
  to,
  statement,
  aged,
  message,
  agingIsCurrent,
}: {
  company: CompanyHeader;
  customerName: string;
  accountNo: string | null;
  from: Date;
  to: Date;
  statement: Statement;
  aged: AgedSummary;
  message: string;
  /** False when the statement runs to a past date — see the note below. */
  agingIsCurrent: boolean;
}) {
  const cityLine = [company.city, company.state, company.postalCode]
    .filter(Boolean)
    .join(", ");

  return (
    <div
      className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[8.5in] min-h-[11in] p-[0.5in] text-qb-ink"
      data-statement={accountNo ?? customerName}
    >
      <div className="flex justify-between items-start border-b-2 border-qb-ink pb-2">
        <div>
          <div className="text-[16pt] font-semibold">{company.legalName}</div>
          {company.address1 ? <div className="text-[9pt]">{company.address1}</div> : null}
          {cityLine ? <div className="text-[9pt]">{cityLine}</div> : null}
          {company.phone ? <div className="text-[9pt]">{company.phone}</div> : null}
          {company.email ? <div className="text-[9pt]">{company.email}</div> : null}
        </div>
        <div className="text-right">
          <div className="text-[18pt] font-semibold tracking-wide">STATEMENT</div>
          <div className="text-[9pt]">
            Statement date <span className="font-qbMono">{isoDay(to)}</span>
          </div>
          <div className="text-[9pt]">
            Period <span className="font-qbMono">{isoDay(from)}</span> to{" "}
            <span className="font-qbMono">{isoDay(to)}</span>
          </div>
          {accountNo ? (
            <div className="text-[9pt]">
              Account <span className="font-qbMono">{accountNo}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-4 mb-3">
        <div className="text-[9pt] text-qb-inkMuted">Account of</div>
        <div className="text-[12pt] font-semibold">{customerName}</div>
      </div>

      <table className="w-full text-[9.5pt] border-collapse">
        <thead>
          <tr className="border-b border-qb-ink">
            <th className="text-left py-1 w-[90px]">Date</th>
            <th className="text-left py-1 w-[110px]">Document</th>
            <th className="text-left py-1">Details</th>
            <th className="text-right py-1 w-[90px]">Charges</th>
            <th className="text-right py-1 w-[90px]">Credits</th>
            <th className="text-right py-1 w-[100px]">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-qb-line">
            <td className="py-1 font-qbMono">{isoDay(from)}</td>
            <td className="py-1" colSpan={2}>
              <em>Balance brought forward</em>
            </td>
            <td />
            <td />
            <td className="py-1 text-right font-qbMono">
              <span data-figure="opening">{formatAccounting(statement.opening)}</span>
            </td>
          </tr>

          {statement.rows.map((r, i) => (
            <tr key={r.label + i} className="border-b border-qb-line">
              <td className="py-1 font-qbMono">{isoDay(r.date)}</td>
              <td className="py-1 font-qbMono">{r.label}</td>
              <td className="py-1">
                {r.kind === "PAYMENT"
                  ? "Payment received"
                  : r.kind === "CREDIT"
                    ? "Credit"
                    : r.kind === "INVOICE"
                      ? "Invoice"
                      : "Adjustment"}
                {r.memo ? <span className="text-qb-inkMuted"> — {r.memo}</span> : null}
              </td>
              <td className="py-1 text-right font-qbMono">
                {r.charge !== 0 ? formatMoney(r.charge) : ""}
              </td>
              <td className="py-1 text-right font-qbMono">
                {r.credit !== 0 ? formatMoney(r.credit) : ""}
              </td>
              <td className="py-1 text-right font-qbMono">
                {formatAccounting(r.runningBalance)}
              </td>
            </tr>
          ))}

          {statement.quiet ? (
            <tr>
              <td colSpan={6} className="py-2 text-center text-qb-inkMuted">
                No activity in this period.
              </td>
            </tr>
          ) : null}

          <tr className="border-t-2 border-qb-ink font-semibold">
            <td className="py-1" colSpan={3}>
              Balance due
            </td>
            <td className="py-1 text-right font-qbMono">
              <span data-figure="charges">{formatMoney(statement.totalCharges)}</span>
            </td>
            <td className="py-1 text-right font-qbMono">
              <span data-figure="credits">{formatMoney(statement.totalCredits)}</span>
            </td>
            <td className="py-1 text-right font-qbMono text-[11pt]">
              <span data-figure="closing">{formatAccounting(statement.closing)}</span>
            </td>
          </tr>
        </tbody>
      </table>

      <div className="mt-5 flex justify-between items-start gap-6">
        <div className="text-[9.5pt] max-w-[3.6in]" data-statement-message="true">
          {message}
        </div>
        <table className="text-[9pt] border-collapse">
          <thead>
            <tr className="border-b border-qb-ink">
              <th className="text-left px-2 py-1" colSpan={2}>
                Aged balance
              </th>
            </tr>
          </thead>
          <tbody>
            {agedRows(aged).map((r) => (
              <tr key={r.label}>
                <td className="px-2 py-[2px]">{r.label}</td>
                <td className="px-2 py-[2px] text-right font-qbMono">
                  <span data-aged={r.label}>{formatMoney(r.amount)}</span>
                </td>
              </tr>
            ))}
            <tr className="border-t border-qb-ink font-semibold">
              <td className="px-2 py-1">Total</td>
              <td className="px-2 py-1 text-right font-qbMono">
                <span data-aged="Total">{formatMoney(aged.total)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {!agingIsCurrent ? (
        <div className="mt-4 text-[8.5pt] text-qb-inkMuted border-t border-qb-line pt-2">
          <span data-note="aging-stale">
            The aged balance above reflects what is unpaid <em>today</em> among
            invoices raised up to {isoDay(to)}, not the position as it stood on
            that date. Ageing needs to know which invoice each payment settled,
            and that is recorded against the payment rather than in the ledger —
            so a back-dated statement can show the period&apos;s activity exactly
            but cannot re-age it. The balance brought forward and the balance due
            are exact for the date shown.
          </span>
        </div>
      ) : null}

      <div className="mt-4 text-[8pt] text-qb-inkMuted">
        Queries about this statement should quote the account number above.
      </div>
    </div>
  );
}
