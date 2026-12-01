import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { ReceivePaymentForm } from "@/components/invoices/ReceivePaymentForm";
import { QbWindow, QbBanner } from "@/components/qb/Ui";

import { IconPayment } from "@/components/qb/icons";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
export const metadata = { title: "Receive Payments" };

export default async function ReceivePaymentPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.SALES_RECEIVE_PAYMENT)) {
    return (
      <QbWindow icon={<IconPayment />} title="Receive Payments">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot receive payments.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  /*
   * Undeposited Funds is offered first and is the ordinary choice: money
   * taken at the counter is not in the bank until someone walks it there,
   * and a deposit then moves the batch across as the single line the
   * statement will show. Taking a payment straight to a bank account is
   * still possible — a card settlement really does land there — so the
   * bank accounts remain on the list.
   */
  const depositChoices = await prisma.account.findMany({
    where: {
      isActive: true,
      OR: [{ subType: "BANK" }, { number: SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS }],
    },
    select: { id: true, number: true, name: true },
    orderBy: { number: "asc" },
  });

  // Undeposited Funds goes first so it is the default, which is the
  // ordinary case. Relying on the account number to sort it there would be
  // wrong — 1000 Operating Checking sorts ahead of 1100 — and that is
  // exactly the kind of accident that silently banks money twice.
  const depositAccounts = [
    ...depositChoices.filter((a) => a.number === SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS),
    ...depositChoices.filter((a) => a.number !== SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS),
  ];

  return <ReceivePaymentForm depositAccounts={depositAccounts} />;
}
