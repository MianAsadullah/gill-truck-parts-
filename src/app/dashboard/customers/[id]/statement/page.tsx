import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { isoDay } from "@/lib/period";
import { loadStatements } from "@/lib/statement-query";
import { QbWindow, QbBanner, QbButton } from "@/components/qb/Ui";
import { IconPeople } from "@/components/qb/icons";
import { StatementSheet } from "@/components/sales/StatementSheet";
import { PrintTrigger } from "@/app/dashboard/invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Customer Statement" };

export default async function CustomerStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconPeople />} title="Customer Statement">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view customer accounts.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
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
    loadStatements({ from, to, customerIds: [id] }),
  ]);

  const s = statements[0];
  if (!s) notFound();

  // Is the aged summary describing the statement date, or today?
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const agingIsCurrent = to.getTime() >= endOfToday.getTime() - 1000;

  const q = "?from=" + isoDay(from) + "&to=" + isoDay(to);

  return (
    <QbWindow
      icon={<IconPeople />}
      title={"Statement — " + s.customerName}
      subtitle={"— " + isoDay(from) + " to " + isoDay(to)}
      toolbar={
        <>
          <QbButton variant="onTitle" size="sm" data-print-button="true">
            Print
          </QbButton>
          <Link href={"/dashboard/statements" + q}>
            <QbButton variant="onTitle" size="sm">
              The run
            </QbButton>
          </Link>
        </>
      }
      bodyClassName="bg-qb-chrome"
    >
      <PrintTrigger />
      <StatementSheet
        company={
          company ?? {
            legalName: "Gill Truck Parts",
            address1: null,
            city: null,
            state: null,
            postalCode: null,
            phone: null,
            email: null,
          }
        }
        customerName={s.customerName}
        accountNo={s.accountNo}
        from={from}
        to={to}
        statement={s.statement}
        aged={s.aged}
        message={s.message}
        agingIsCurrent={agingIsCurrent}
      />
    </QbWindow>
  );
}
