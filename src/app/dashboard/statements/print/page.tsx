import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { isoDay } from "@/lib/period";
import { loadStatements } from "@/lib/statement-query";
import { QbButton, QbEmpty } from "@/components/qb/Ui";
import { StatementSheet } from "@/components/sales/StatementSheet";
import { PrintTrigger } from "@/app/dashboard/invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Print Statements" };

/**
 * The bulk statement run — every account with activity or a balance, one
 * sheet per page.
 *
 * This is the actual workflow. Nobody prints customer statements one at a
 * time; a shop runs the month and posts the lot. Each sheet is its own
 * `qb-print-sheet`, and the page-break rule below is what stops two
 * customers' statements sharing a page — which would be worse than
 * useless, since they go in different envelopes.
 */
export default async function PrintStatementsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; all?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) redirect("/dashboard");

  const sp = await searchParams;
  /*
   * To TODAY, from the first of the current month.
   *
   * The conventional default is the month just gone, because that is when
   * a shop posts statements. It is also the one default that can render a
   * completely blank screen on a system whose activity is all in the
   * current month — which reads as broken rather than as empty. Month end
   * is two keystrokes away in the date fields, and the screen says so.
   */
  const defaultTo = new Date();
  const to = sp.to ? new Date(sp.to + "T23:59:59") : defaultTo;
  const from = sp.from
    ? new Date(sp.from + "T00:00:00")
    : new Date(to.getFullYear(), to.getMonth(), 1);

  const [company, statements] = await Promise.all([
    prisma.companySettings.findUnique({
      where: { id: "default" },
      select: {
        legalName: true,
        address1: true,
        city: true,
        state: true,
        postalCode: true,
        phone: true,
        email: true,
      },
    }),
    loadStatements({ from, to, onlyWithActivityOrBalance: sp.all !== "1" }),
  ]);

  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const agingIsCurrent = to.getTime() >= endOfToday.getTime() - 1000;

  const header = company ?? {
    legalName: "Gill Truck Parts",
    address1: null,
    city: null,
    state: null,
    postalCode: null,
    phone: null,
    email: null,
  };

  return (
    <div className="bg-qb-chrome min-h-screen">
      <PrintTrigger />
      <div className="qb-no-print sticky top-0 z-30 bg-qb-chrome border-b border-qb-line px-3 py-2 flex items-center gap-3">
        <QbButton variant="primary" data-print-button="true">
          Print all {statements.length} statement(s)
        </QbButton>
        <span className="text-[11px] text-qb-inkMuted">
          {isoDay(from)} to {isoDay(to)} — one sheet per account, each on its own
          page.
        </span>
      </div>

      {statements.length === 0 ? (
        <div className="p-6">
          <QbEmpty>No account had activity or a balance in this period.</QbEmpty>
        </div>
      ) : null}

      {statements.map((s) => (
        <div key={s.customerId} className="break-after-page">
          <StatementSheet
            company={header}
            customerName={s.customerName}
            accountNo={s.accountNo}
            from={from}
            to={to}
            statement={s.statement}
            aged={s.aged}
            message={s.message}
            agingIsCurrent={agingIsCurrent}
          />
        </div>
      ))}
    </div>
  );
}
