import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, sumMoney } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconPayment } from "@/components/qb/icons";
import { DepositForm } from "@/components/banking/DepositForm";

export const metadata = { title: "Record Deposits" };

/**
 * Record Deposits.
 *
 * Shows what is sitting in Undeposited Funds waiting to be banked, and
 * the history of what has already gone. The running total of the ticked
 * rows is the number that must match the deposit slip, so it is the one
 * thing on the screen set in large type.
 */
export default async function DepositsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.BANKING_RECORD_DEPOSIT)) {
    return (
      <QbWindow icon={<IconPayment />} title="Record Deposits">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot record deposits.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const undeposited = await prisma.account.findUnique({
    where: { number: SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS },
    select: { id: true, balance: true },
  });

  const [waiting, banks, recent] = await Promise.all([
    undeposited
      ? prisma.customerPayment.findMany({
          where: { depositAccountId: undeposited.id, depositId: null },
          orderBy: { paymentDate: "asc" },
          include: { customer: { select: { companyName: true } } },
        })
      : [],
    prisma.account.findMany({
      where: { subType: "BANK", isActive: true },
      orderBy: { number: "asc" },
      select: { id: true, number: true, name: true },
    }),
    prisma.deposit.findMany({
      orderBy: { depositDate: "desc" },
      take: 25,
      include: {
        account: { select: { number: true, name: true } },
        createdBy: { select: { employeeCode: true } },
        _count: { select: { payments: true } },
      },
    }),
  ]);

  return (
    <DepositForm
      banks={banks}
      undepositedBalance={num(undeposited?.balance ?? 0)}
      waiting={waiting.map((p) => ({
        id: p.id,
        paymentNo: p.paymentNo,
        paymentDate: p.paymentDate.toISOString(),
        customerName: p.customer.companyName,
        method: p.method,
        referenceNo: p.referenceNo,
        amount: num(p.amount),
      }))}
      recent={recent.map((d) => ({
        id: d.id,
        depositNo: d.depositNo,
        depositDate: d.depositDate.toISOString(),
        account: d.account.number + " " + d.account.name,
        total: num(d.total),
        count: d._count.payments,
        status: d.status,
        by: d.createdBy.employeeCode,
        memo: d.memo,
      }))}
    />
  );
}
