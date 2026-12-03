import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { parseDayKey, tendersForDay } from "@/lib/cash-close-query";
import { dayBounds } from "@/lib/cash-close";
import { describeCard } from "@/lib/card-payment";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconPayment } from "@/components/qb/icons";
import { CloseDayForm } from "@/components/sales/CloseDayForm";

export const metadata = { title: "Close the Day" };

function todayKey() {
  const d = new Date();
  return (
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")
  );
}

/**
 * End-of-day cash close. Counter staff take the payments, so counter staff
 * close the day; a variance is flagged in the audit log for the owner rather
 * than blocked, because a drawer that is $2 short still has to be closed.
 */
export default async function CloseDayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_RECEIVE_PAYMENT)) {
    return (
      <QbWindow icon={<IconPayment />} title="Close the Day">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot close the day.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { date: requested } = await searchParams;
  const date = requested && parseDayKey(requested) ? requested : todayKey();
  const parts = parseDayKey(date)!;

  const { start, end } = dayBounds(new Date(parts.y, parts.m - 1, parts.d));
  const [tenders, closed, cards] = await Promise.all([
    tendersForDay(date),
    prisma.cashClose.findUnique({
      where: { closeDate: new Date(Date.UTC(parts.y, parts.m - 1, parts.d)) },
    }),
    prisma.customerPayment.findMany({
      where: { method: "CREDIT_CARD", paymentDate: { gte: start, lt: end } },
      orderBy: { createdAt: "asc" },
      select: {
        paymentNo: true, amount: true, cardBrand: true, cardLast4: true, cardAuthCode: true,
        customer: { select: { companyName: true } },
      },
    }),
  ]);

  return (
    <QbWindow icon={<IconPayment />} title="Close the Day" subtitle={"— " + date} bodyClassName="bg-qb-chrome">
      <CloseDayForm
        date={date}
        tenders={tenders ?? []}
        cardPayments={cards.map((c) => ({
          paymentNo: c.paymentNo,
          customer: c.customer.companyName,
          amount: num(c.amount),
          card: describeCard({ brand: c.cardBrand, last4: c.cardLast4, authCode: c.cardAuthCode }),
        }))}
        closed={
          closed
            ? {
                counted: num(closed.countedCash),
                expected: num(closed.expectedCash),
                variance: num(closed.variance),
                by: closed.closedByName,
                cardSettled: closed.cardSettled === null ? null : num(closed.cardSettled),
                cardVariance: closed.cardVariance === null ? null : num(closed.cardVariance),
              }
            : null
        }
      />
    </QbWindow>
  );
}
