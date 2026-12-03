import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { parseDayKey, tendersForDay } from "@/lib/cash-close-query";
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

  const [tenders, closed] = await Promise.all([
    tendersForDay(date),
    prisma.cashClose.findUnique({
      where: { closeDate: new Date(Date.UTC(parts.y, parts.m - 1, parts.d)) },
    }),
  ]);

  return (
    <QbWindow icon={<IconPayment />} title="Close the Day" subtitle={"— " + date} bodyClassName="bg-qb-chrome">
      <CloseDayForm
        date={date}
        tenders={tenders ?? []}
        closed={
          closed
            ? {
                counted: num(closed.countedCash),
                expected: num(closed.expectedCash),
                variance: num(closed.variance),
                by: closed.closedByName,
              }
            : null
        }
      />
    </QbWindow>
  );
}
