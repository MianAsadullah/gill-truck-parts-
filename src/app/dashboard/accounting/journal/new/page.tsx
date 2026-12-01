import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { isoDay, firstOpenDate } from "@/lib/period";
import { currentClosingDate } from "@/server/actions/period";
import { QbWindow, QbBanner, QbButton } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { JournalEntryForm } from "@/components/accounting/JournalEntryForm";

export const metadata = { title: "Make General Journal Entries" };

export default async function NewJournalEntryPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Make General Journal Entries">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot post journal entries.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const accounts = await prisma.account.findMany({
    where: { isActive: true },
    orderBy: { number: "asc" },
    select: { id: true, number: true, name: true, subType: true },
  });

  const closedThrough = await currentClosingDate();
  const open = closedThrough ? firstOpenDate(closedThrough) : null;

  return (
    <QbWindow
      icon={<IconLedger />}
      title="Make General Journal Entries"
      subtitle="— depreciation, accruals and corrections"
      toolbar={
        <Link href="/dashboard/accounting/journal">
          <QbButton variant="onTitle" size="sm">
            Journal
          </QbButton>
        </Link>
      }
    >
      <JournalEntryForm
        accounts={accounts}
        today={isoDay(new Date())}
        closedThrough={closedThrough ? isoDay(closedThrough) : null}
        firstOpen={open ? isoDay(open) : null}
      />
    </QbWindow>
  );
}
