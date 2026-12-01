import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { isoDay } from "@/lib/period";
import { QbWindow, QbBanner, QbButton } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { NewAssetForm } from "@/components/accounting/NewAssetForm";

export const metadata = { title: "Enter a Fixed Asset" };

export default async function NewAssetPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Enter a Fixed Asset">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot maintain the fixed asset
            register.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const accounts = await prisma.account.findMany({
    where: { isActive: true },
    orderBy: { number: "asc" },
    select: { id: true, number: true, name: true, type: true, subType: true },
  });

  /*
   * The three pickers offer only accounts that can legitimately play each
   * part. The action re-checks all three — the form narrowing the choice is
   * a convenience, not the control.
   */
  const assetAccounts = accounts.filter(
    (a) => a.type === "ASSET" && a.subType === "FIXED_ASSET",
  );
  const expenseAccounts = accounts.filter(
    (a) => a.type === "EXPENSE" || a.type === "OTHER_EXPENSE",
  );

  if (assetAccounts.length < 2) {
    return (
      <QbWindow icon={<IconLedger />} title="Enter a Fixed Asset">
        <div className="p-3">
          <QbBanner variant="warn" title="The chart needs two fixed-asset accounts first">
            A fixed asset needs an account for its <strong>cost</strong> and a
            separate contra-asset account for its{" "}
            <strong>accumulated depreciation</strong>. This chart has{" "}
            {assetAccounts.length}{" "}
            {assetAccounts.length === 1 ? "account" : "accounts"} with the
            fixed-asset kind, so there is nothing to depreciate into.{" "}
            <Link
              href="/dashboard/accounting/accounts"
              className="text-qb-blue hover:underline"
            >
              Add one in the chart of accounts
            </Link>{" "}
            — 1520 Accumulated Depreciation is the usual number.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  return (
    <QbWindow
      icon={<IconLedger />}
      title="Enter a Fixed Asset"
      subtitle="— a thing the shop already owns"
      toolbar={
        <Link href="/dashboard/accounting/assets">
          <QbButton variant="onTitle" size="sm">
            Register
          </QbButton>
        </Link>
      }
    >
      <NewAssetForm
        assetAccounts={assetAccounts}
        accumAccounts={assetAccounts}
        expenseAccounts={expenseAccounts}
        today={isoDay(new Date())}
      />
    </QbWindow>
  );
}
