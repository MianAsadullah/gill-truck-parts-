import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import {
  ChartOfAccountsTable,
  type CoaRow,
} from "@/components/accounting/ChartOfAccountsTable";

export const metadata = { title: "Chart of Accounts" };

/**
 * Chart of Accounts (ACC).
 *
 * Grouped by account type in the conventional balance-sheet-then-P&L order,
 * with each account's running balance on its natural side. Balances come
 * from the `balance` column that `postJournalEntry` maintains, so this list
 * and the trial balance are always the same numbers.
 *
 * WHY THE REFERENCE COUNTS ARE LOADED HERE
 * ----------------------------------------
 * Whether an account may be deactivated depends on whether anything else
 * still names it — a product's income account, a chequebook's GL account, a
 * tax component's collection account. The screen could leave that to a
 * failed submit, but then every Deactivate button looks available and a
 * third of them are not. So the counts are gathered up-front with one
 * grouped query per relation (ten queries, not ten per account) and the
 * buttons carry the real reason.
 */
export default async function ChartOfAccountsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Chart of Accounts">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  const canEdit = user.permissions.includes(PERM.ACCOUNTING_EDIT_COA);

  const [
    accounts,
    billLines,
    chequeLines,
    vendorCreditLines,
    documentTaxLines,
    itemIncome,
    itemCogs,
    itemInventory,
    bankAccounts,
    deposits,
    taxComponents,
  ] = await Promise.all([
    prisma.account.findMany({
      orderBy: { number: "asc" },
      include: {
        _count: { select: { journalLines: true, children: true } },
      },
    }),
    prisma.billLine.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.chequeLine.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.vendorCreditLine.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.documentTaxLine.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.product.groupBy({ by: ["incomeAccountId"], _count: { _all: true } }),
    prisma.product.groupBy({ by: ["cogsAccountId"], _count: { _all: true } }),
    prisma.product.groupBy({ by: ["inventoryAccountId"], _count: { _all: true } }),
    prisma.bankAccount.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.deposit.groupBy({ by: ["accountId"], _count: { _all: true } }),
    prisma.taxComponent.groupBy({ by: ["accountId"], _count: { _all: true } }),
  ]);

  /** Turn a groupBy result into id → count, ignoring null keys. */
  function tally(
    groups: { _count: { _all: number } }[],
    key: string,
  ): Map<string, number> {
    const m = new Map<string, number>();
    for (const g of groups) {
      const id = (g as unknown as Record<string, string | null>)[key];
      if (id) m.set(id, g._count._all);
    }
    return m;
  }

  const refs: { label: string; by: Map<string, number> }[] = [
    { label: "bill line(s)", by: tally(billLines, "accountId") },
    { label: "cheque line(s)", by: tally(chequeLines, "accountId") },
    { label: "supplier-credit line(s)", by: tally(vendorCreditLines, "accountId") },
    { label: "tax line(s) on documents", by: tally(documentTaxLines, "accountId") },
    { label: "item(s) use it as their income account", by: tally(itemIncome, "incomeAccountId") },
    { label: "item(s) use it as their COGS account", by: tally(itemCogs, "cogsAccountId") },
    { label: "item(s) use it as their inventory account", by: tally(itemInventory, "inventoryAccountId") },
    { label: "chequebook(s) post to it", by: tally(bankAccounts, "accountId") },
    { label: "deposit(s) were banked into it", by: tally(deposits, "accountId") },
    { label: "tax component(s) collect into it", by: tally(taxComponents, "accountId") },
  ];

  const rows: CoaRow[] = accounts.map((a) => ({
    id: a.id,
    number: a.number,
    name: a.name,
    type: a.type,
    subType: a.subType,
    description: a.description,
    isActive: a.isActive,
    isSystem: a.isSystem,
    balance: num(a.balance),
    journalLineCount: a._count.journalLines,
    childCount: a._count.children,
    references: refs
      .map((r) => ({ label: r.label, count: r.by.get(a.id) ?? 0 }))
      .filter((r) => r.count > 0),
  }));

  return <ChartOfAccountsTable rows={rows} canEdit={canEdit} />;
}
