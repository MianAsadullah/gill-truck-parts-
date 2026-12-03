import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, num } from "@/lib/money";
import { daysToPay } from "@/lib/report-math";
import { isoDay } from "@/lib/sales-order-invoice";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbInput } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";
import { ExportCsvButton } from "@/components/reports/ExportCsvButton";

export const metadata = { title: "Average Days to Pay" };

function parseDay(v: string | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Average Days to Pay (REP).
 *
 * For every fully paid invoice dated in the range: days from the invoice
 * date to the payment that finished paying it. Unpaid and part-paid invoices
 * are not here (they are on A/R Aging); an invoice settled only by a credit
 * memo has no payment date and is left out, which the note under the table
 * says. Each customer links to their statement for the transaction list.
 */
export default async function DaysToPayReport({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.REPORTS_VIEW_SALES)) {
    return (
      <QbWindow icon={<IconReport />} title="Average Days to Pay">
        <div className="p-3"><QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot run sales reports.</QbBanner></div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const today = new Date();
  const to = parseDay(params.to) ?? new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const from = parseDay(params.from) ?? new Date(to.getFullYear() - 1, to.getMonth(), to.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);

  const invoices = await prisma.invoice.findMany({
    where: { status: "PAID", invoiceDate: { gte: from, lt: end } },
    take: 20000,
    select: {
      invoiceDate: true, total: true,
      customer: { select: { id: true, companyName: true } },
      payments: { select: { payment: { select: { paymentDate: true } } } },
    },
  });

  const paid = invoices.flatMap((i) => {
    if (i.payments.length === 0) return [];
    const last = i.payments.reduce((m, p) => (p.payment.paymentDate > m ? p.payment.paymentDate : m), i.payments[0].payment.paymentDate);
    return [{ customerId: i.customer.id, customer: i.customer.companyName, invoiceDate: i.invoiceDate, paidDate: last, total: num(i.total) }];
  });
  const rows = daysToPay(paid);
  const skipped = invoices.length - paid.length;
  const totalPaid = rows.reduce((a, r) => a + r.totalPaid, 0);
  const overall = totalPaid > 0 ? Math.round((rows.reduce((a, r) => a + r.weightedDays * r.totalPaid, 0) / totalPaid) * 10) / 10 : 0;

  return (
    <QbWindow
      icon={<IconReport />}
      title="Average Days to Pay"
      subtitle={"— " + from.toLocaleDateString("en-US") + " to " + to.toLocaleDateString("en-US")}
      bodyClassName="bg-white"
    >
      <form method="get" className="qb-no-print flex flex-wrap items-end gap-2 p-2 border-b border-qb-border bg-qb-chrome">
        <label className="text-qb-xs flex flex-col">Invoiced from<QbInput type="date" name="from" defaultValue={isoDay(from)} /></label>
        <label className="text-qb-xs flex flex-col">To<QbInput type="date" name="to" defaultValue={isoDay(to)} /></label>
        <QbButton type="submit" size="sm" variant="primary">Run</QbButton>
        <span className="ml-auto flex items-center gap-2">
          {user.permissions.includes(PERM.REPORTS_EXPORT) ? (
            <ExportCsvButton
              report="Average days to pay"
              fileName="average-days-to-pay.csv"
              headers={["Customer", "Paid invoices", "Average days", "Value-weighted days", "Slowest (days)", "Total paid"]}
              rows={rows.map((r) => [r.customer, r.invoices, r.averageDays, r.weightedDays, r.slowestDays, r.totalPaid])}
            />
          ) : null}
          <Link href="/dashboard/reports" className="qb-btn qb-btn-sm">All reports</Link>
        </span>
      </form>

      <div className="p-2 text-qb">
        Across all customers: <span className="font-bold font-qbMono">{overall}</span> days, weighted by invoice value,
        over {paid.length} paid invoice{paid.length === 1 ? "" : "s"}.
      </div>

      {rows.length === 0 ? (
        <div className="p-3"><QbEmpty>No invoices dated in this period have been paid in full.</QbEmpty></div>
      ) : (
        <table className="qb-table w-full">
          <thead>
            <tr>
              <th className="text-left">Customer</th><th className="text-right">Paid invoices</th><th className="text-right">Average days</th>
              <th className="text-right">Value-weighted days</th><th className="text-right">Slowest</th><th className="text-right">Total paid</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.customerId}>
                <td><Link href={"/dashboard/customers/" + r.customerId + "/statement"} className="text-qb-blue hover:underline">{r.customer}</Link></td>
                <td className="text-right font-qbMono">{r.invoices}</td>
                <td className="text-right font-qbMono">{r.averageDays}</td>
                <td className="text-right font-qbMono font-bold">{r.weightedDays}</td>
                <td className="text-right font-qbMono">{r.slowestDays}</td>
                <td className="text-right font-qbMono">{formatMoney(r.totalPaid)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="p-2 text-qb-xs text-qb-inkMuted">
        Slowest payers first. &ldquo;Value-weighted&rdquo; counts a late large invoice more than a late small one.
        Click a customer for their transaction list.
        {skipped > 0 ? " " + skipped + " paid invoice(s) were settled without a payment (by credit) and are not counted." : ""}
      </p>
    </QbWindow>
  );
}
