import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatPercent, num, round2, sumMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbInput } from "@/components/qb/Ui";

import { IconReport } from "@/components/qb/icons";
export const metadata = { title: "Sales Tax Liability" };

/**
 * Sales Tax Liability (REP).
 *
 * Splits each tax code's sales into taxable and non-taxable and shows the
 * tax actually collected, then reconciles the total against the Sales Tax
 * Payable account. The reconciliation line is the point of the report: a
 * mismatch between what was charged and what was posted is what turns into
 * a problem at filing time.
 */
export default async function SalesTaxPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.REPORTS_VIEW_SALES)) {
    return (
      <QbWindow icon={<IconReport />} title="Sales Tax Liability">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot run sales reports.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const from = params.from ? new Date(params.from + "T00:00:00") : null;
  const to = params.to ? new Date(params.to + "T23:59:59") : null;

  const invoices = await prisma.invoice.findMany({
    where: {
      status: { not: "VOID" },
      ...(from || to
        ? { invoiceDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
    },
    select: {
      id: true,
      subtotal: true,
      taxTotal: true,
      taxRate: true,
      taxCode: { select: { id: true, code: true, name: true, rate: true, agency: true } },
      customer: { select: { taxExempt: true } },
      lines: { select: { amount: true, isTaxable: true } },
    },
  });

  /*
   * The by-authority breakdown, read from what each document actually
   * snapshotted rather than from today's rates. A return filed from live
   * rates cannot be reconciled against the invoices that produced it —
   * and a rate that changed mid-quarter would silently restate the
   * earlier half.
   *
   * Credits are included and carry negative amounts, because a return
   * reduces what is owed to that authority.
   */
  const taxLines = await prisma.documentTaxLine.findMany({
    where: {
      OR: [
        {
          invoice: {
            status: { not: "VOID" },
            ...(from || to
              ? { invoiceDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
              : {}),
          },
        },
        {
          creditMemo: {
            status: { notIn: ["VOID", "DRAFT"] },
            ...(from || to
              ? { creditDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
              : {}),
          },
        },
      ],
    },
    include: { account: { select: { number: true, name: true } } },
  });

  interface AuthorityRow {
    authority: string;
    names: Set<string>;
    account: string;
    taxableBase: number;
    charged: number;
    credited: number;
  }
  const byAuthority = new Map<string, AuthorityRow>();
  for (const line of taxLines) {
    const key = line.authority;
    const row = byAuthority.get(key) ?? {
      authority: key,
      names: new Set<string>(),
      account: line.account ? line.account.number + " " + line.account.name : "2200 Sales Tax Payable",
      taxableBase: 0,
      charged: 0,
      credited: 0,
    };
    row.names.add(line.name);
    row.taxableBase = round2(row.taxableBase + num(line.taxableBase));
    const amt = num(line.amount);
    if (amt >= 0) row.charged = round2(row.charged + amt);
    else row.credited = round2(row.credited + amt);
    byAuthority.set(key, row);
  }
  const authorityRows = [...byAuthority.values()].sort((a, b) =>
    b.charged + b.credited - (a.charged + a.credited),
  );
  const authorityTotal = round2(
    authorityRows.reduce((s, r) => s + r.charged + r.credited, 0),
  );

  type Bucket = {
    key: string;
    code: string;
    name: string;
    agency: string;
    rate: number;
    taxable: number;
    nonTaxable: number;
    tax: number;
    invoices: number;
  };

  const buckets = new Map<string, Bucket>();

  for (const inv of invoices) {
    const key = inv.taxCode?.id ?? (inv.customer.taxExempt ? "EXEMPT" : "NONE");
    const bucket = buckets.get(key) ?? {
      key,
      code: inv.taxCode?.code ?? (inv.customer.taxExempt ? "EXEMPT" : "NON"),
      name: inv.taxCode?.name ?? (inv.customer.taxExempt ? "Tax exempt / resale" : "No tax code"),
      agency: inv.taxCode?.agency ?? "—",
      rate: num(inv.taxCode?.rate ?? inv.taxRate),
      taxable: 0,
      nonTaxable: 0,
      tax: 0,
      invoices: 0,
    };

    const taxable = sumMoney(inv.lines.filter((l) => l.isTaxable).map((l) => l.amount));
    const nonTaxable = sumMoney(inv.lines.filter((l) => !l.isTaxable).map((l) => l.amount));

    // A tax-exempt customer's lines may still be flagged taxable on the
    // item; what matters for the return is that no tax was charged.
    bucket.taxable = round2(bucket.taxable + (inv.customer.taxExempt ? 0 : taxable));
    bucket.nonTaxable = round2(
      bucket.nonTaxable + (inv.customer.taxExempt ? taxable + nonTaxable : nonTaxable),
    );
    bucket.tax = round2(bucket.tax + num(inv.taxTotal));
    bucket.invoices += 1;
    buckets.set(key, bucket);
  }

  const rows = [...buckets.values()].sort((a, b) => b.tax - a.tax);
  const totalTaxable = sumMoney(rows.map((r) => r.taxable));
  const totalNonTaxable = sumMoney(rows.map((r) => r.nonTaxable));
  const totalTax = sumMoney(rows.map((r) => r.tax));

  const payable = await prisma.account.findUnique({
    where: { number: "2200" },
    select: { balance: true, number: true, name: true },
  });
  const glTax = payable ? num(payable.balance) : null;
  // Only comparable when the report covers all time.
  const comparable = !from && !to && glTax !== null;
  const drift = comparable ? round2(glTax - totalTax) : null;

  return (
    <QbWindow icon={<IconReport />}
      title="Sales Tax Liability"
      subtitle={
        "— " +
        (from ? from.toLocaleDateString("en-US") : "all time") +
        " to " +
        (to ? to.toLocaleDateString("en-US") : "today")
      }
      bodyClassName="bg-white"
    >
      <form
        method="get"
        className="bg-qb-chrome border-b border-qb-line px-2 py-1 flex items-end gap-2 sticky top-0 z-20"
      >
        <div>
          <label htmlFor="from" className="qb-label block">From</label>
          <QbInput id="from" name="from" type="date" defaultValue={params.from ?? ""} className="w-[140px]" />
        </div>
        <div>
          <label htmlFor="to" className="qb-label block">To</label>
          <QbInput id="to" name="to" type="date" defaultValue={params.to ?? ""} className="w-[140px]" />
        </div>
        <QbButton type="submit" size="sm">Refresh</QbButton>
      </form>

      <div className="p-2 space-y-2">
        {drift !== null && Math.abs(drift) > 0.005 ? (
          <QbBanner variant="err" title="Collected tax does not agree with the ledger">
            Sales Tax Payable ({payable?.number}) shows {formatMoney(glTax ?? 0)} but invoices
            total {formatMoney(totalTax)} — a difference of {formatMoney(Math.abs(drift))}.
          </QbBanner>
        ) : comparable ? (
          <QbBanner variant="ok">
            Agrees with Sales Tax Payable ({formatMoney(glTax ?? 0)}).
          </QbBanner>
        ) : null}

        {rows.length === 0 ? (
          <QbEmpty>No sales in this period.</QbEmpty>
        ) : (
          <table className="qb-grid">
            <thead>
              <tr>
                <th style={{ width: 174 }}>Tax Code</th>
                <th>Jurisdiction</th>
                <th style={{ width: 174 }}>Agency</th>
                <th style={{ width: 96 }} className="text-right">Rate</th>
                <th style={{ width: 87 }} className="text-right">Invoices</th>
                <th style={{ width: 183 }} className="text-right">Taxable Sales</th>
                <th style={{ width: 183 }} className="text-right">Non-Taxable</th>
                <th style={{ width: 174 }} className="text-right">Tax Collected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="font-qbMono">{r.code}</td>
                  <td>{r.name}</td>
                  <td className="text-qb-xs">{r.agency}</td>
                  <td className="qb-grid-num">{formatPercent(r.rate, 3)}</td>
                  <td className="qb-grid-num text-qb-inkMuted">{r.invoices}</td>
                  <td className="qb-grid-num">{formatMoney(r.taxable)}</td>
                  <td className="qb-grid-num text-qb-inkMuted">{formatMoney(r.nonTaxable)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(r.tax)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-qb-grid-header font-bold">
                <td colSpan={5} className="border border-qb-gridLine px-1 text-right">TOTAL</td>
                <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(totalTaxable)}</td>
                <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(totalNonTaxable)}</td>
                <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(totalTax)}</td>
              </tr>
            </tfoot>
          </table>
        )}

        {authorityRows.length > 0 ? (
          <div className="pt-2">
            <div className="qb-card-heading mb-1">
              What is owed to each authority
            </div>
            <p className="text-qb-xs text-qb-inkMuted mb-1">
              Each of these is filed with and paid to a different body, so
              the single figure above cannot be remitted as it stands.
              Figures come from what each document snapshotted, not from
              today&apos;s rates — a rate change mid-quarter does not
              restate the earlier half.
            </p>
            <table className="qb-grid min-w-[1120px]">
              <thead>
                <tr>
                  <th style={{ width: 230 }}>Authority</th>
                  <th>Component</th>
                  <th style={{ width: 290 }}>Liability account</th>
                  <th style={{ width: 170 }} className="text-right">Charged</th>
                  <th style={{ width: 170 }} className="text-right">Credited back</th>
                  <th style={{ width: 170 }} className="text-right">Net owed</th>
                </tr>
              </thead>
              <tbody>
                {authorityRows.map((r) => (
                  <tr key={r.authority}>
                    <td className="font-bold">{r.authority}</td>
                    <td className="qb-cell-wrap text-qb-xs">
                      {[...r.names].join(", ")}
                    </td>
                    <td className="font-qbMono text-qb-xs truncate">{r.account}</td>
                    <td className="qb-grid-num">{formatMoney(r.charged)}</td>
                    <td className="qb-grid-num text-qb-inkMuted">
                      {r.credited === 0 ? "—" : formatMoney(r.credited)}
                    </td>
                    <td className="qb-grid-num font-bold">
                      {formatMoney(r.charged + r.credited)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-qb-grid-header font-bold">
                  <td colSpan={5} className="border border-qb-gridLine px-1 text-right">
                    TOTAL ACROSS ALL AUTHORITIES
                  </td>
                  <td className="border border-qb-gridLine px-1 qb-grid-num">
                    {formatMoney(authorityTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : null}
      </div>
    </QbWindow>
  );
}
