import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, round2 } from "@/lib/money";
import { companyCurrency, getPayKpis, iso, loadBillList } from "@/lib/vendor-bills";
import { listLocations } from "@/lib/locations";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconBill } from "@/components/qb/icons";
import { PayBillsForm, type PayFromOption, type PayableBill } from "@/components/purchasing/PayBillsForm";
import { BillList, type StatusFilter } from "@/components/purchasing/BillList";
import { billsCompanyName } from "@/components/purchasing/BillsHeader";
import { AmountTile, BillsTabs, BillsTitle, btnPlain, money, type RangeKey } from "@/components/purchasing/bills-kit";
import { MoreMenu, NewBillSplit } from "@/components/purchasing/bills-ui";
import { BillIcon } from "@/components/purchasing/bill-icons";

export const metadata = { title: "Vendor Bills & Payments" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthDay = (isoDate: string) => {
  const [, m, d] = isoDate.split("-");
  return MONTHS[Number(m) - 1] + " " + Number(d);
};

const STATUS_PARAM: Record<string, StatusFilter> = {
  all: "all",
  unpaid: "unpaid",
  draft: "Draft",
  open: "Open",
  partial: "Partially Paid",
  overdue: "Overdue",
  paid: "Paid",
  void: "Voided",
};

/**
 * Pay Bills (`?filter=unpaid`) and Bill List (no filter), the second and
 * third tabs of Vendor Bills & Payments.
 */
export default async function BillsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    bills?: string;
    vendor?: string;
    due?: string;
    status?: string;
    range?: string;
  }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.PURCHASING_VIEW)) {
    return (
      <QbWindow icon={<IconBill />} title="Bills">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view payables.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const can = (p: string) => user.permissions.includes(p as never);
  const canPay = can(PERM.PURCHASING_PAY_BILL);
  const canEnter = can(PERM.PURCHASING_ENTER_BILL);
  const canCredit = can(PERM.PURCHASING_VENDOR_CREDIT);
  const canReceive = can(PERM.PURCHASING_RECEIVE);
  const canCheque = can(PERM.BANKING_WRITE_CHEQUE);
  const company = await billsCompanyName();

  /* ── Pay Bills ─────────────────────────────────────────────────── */

  if (params.filter === "unpaid" && canPay) {
    const [openBills, credits, chequeBooks, glAccounts, kpis] = await Promise.all([
      prisma.bill.findMany({
        where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, balanceDue: { gt: 0 } },
        orderBy: [{ dueDate: "asc" }, { billDate: "asc" }],
        include: { vendor: { select: { companyName: true } } },
      }),
      prisma.vendorCredit.groupBy({
        by: ["vendorId"],
        where: { status: "OPEN", balanceRemaining: { gt: 0 } },
        _sum: { balanceRemaining: true },
      }),
      prisma.bankAccount.findMany({
        where: { isActive: true, account: { isActive: true } },
        select: { id: true, name: true, accountId: true, nextChequeNumber: true },
        orderBy: { name: "asc" },
      }),
      prisma.account.findMany({
        where: { subType: { in: ["BANK", "CREDIT_CARD"] }, isActive: true },
        select: { id: true, number: true, name: true },
        orderBy: { number: "asc" },
      }),
      getPayKpis(),
    ]);

    const payable: PayableBill[] = openBills.map((b) => ({
      id: b.id,
      billNo: b.billNo,
      vendorId: b.vendorId,
      vendorName: b.vendor.companyName,
      billDate: iso(b.billDate),
      dueDate: b.dueDate ? iso(b.dueDate) : null,
      total: num(b.total),
      paid: num(b.amountPaid),
      balance: num(b.balanceDue),
    }));
    const creditsByVendor: Record<string, number> = {};
    for (const c of credits) creditsByVendor[c.vendorId] = round2(num(c._sum.balanceRemaining));

    const linked = new Set(chequeBooks.map((c) => c.accountId));
    const payFrom: PayFromOption[] = [
      ...chequeBooks.map((c) => ({
        key: "bk:" + c.id,
        label: c.name,
        accountId: c.accountId,
        chequeBookId: c.id,
        nextChequeNumber: c.nextChequeNumber,
      })),
      ...glAccounts
        .filter((a) => !linked.has(a.id))
        .map((a) => ({
          key: "gl:" + a.id,
          label: a.number + " · " + a.name,
          accountId: a.id,
          chequeBookId: null,
          nextChequeNumber: null,
        })),
    ];

    const due = params.due === "week" || params.due === "overdue" ? params.due : "all";

    return (
      <div className="space-y-[14px]">
        <BillsTitle
          subtitle="Enter vendor bills, match POs/receipts, and make payments"
          company={company}
          actions={
            <>
              <NewBillSplit
                canEnter={canEnter}
                canCredit={canCredit}
                canReceive={canReceive}
                canPay={canPay}
                vendorId={params.vendor ?? null}
              />
              <Link href="/dashboard/vendor-credits" className={btnPlain}>
                <BillIcon name="card" size={18} />
                Vendor Credits
              </Link>
              <MoreMenu
                items={[
                  { label: "Bill list", href: "/dashboard/bills", icon: "list" },
                  { label: "Vendor activity", href: "/dashboard/bills/activity", icon: "clock" },
                  { label: "Cheque register", href: "/dashboard/cheques", icon: "printer", disabled: !canCheque },
                  { label: "Purchase orders", href: "/dashboard/purchase-orders", icon: "cart" },
                ]}
              />
            </>
          }
        />
        <PayBillsForm
          key={(params.bills ?? "") + "|" + (params.vendor ?? "") + "|" + due}
          bills={payable}
          creditsByVendor={creditsByVendor}
          payFrom={payFrom}
          preselectedBillIds={(params.bills ?? "").split(",").filter(Boolean)}
          preselectedVendorId={params.vendor ?? null}
          initialDue={due}
          canCredit={canCredit}
          canCheque={canCheque}
          today={iso(new Date())}
          tiles={
            <div className="grid grid-cols-2 gap-[14px] xl:grid-cols-4">
              <AmountTile
                tone="blue"
                icon="doc"
                label="Total Outstanding"
                amount={money(kpis.outstanding.amount)}
                sub={
                  <>
                    {kpis.outstanding.bills} bills <span className="mx-1">·</span> {kpis.outstanding.vendors} vendors
                  </>
                }
              />
              <AmountTile
                tone="blue"
                icon="calendar"
                label="Due This Week"
                amount={money(kpis.dueThisWeek.amount)}
                sub={
                  <>
                    {kpis.dueThisWeek.bills} bills <span className="mx-1">·</span>{" "}
                    {monthDay(kpis.dueThisWeek.from)} – {monthDay(kpis.dueThisWeek.to)}
                  </>
                }
              />
              <AmountTile
                tone="red"
                icon="alert"
                label="Overdue"
                amount={money(kpis.overdue.amount)}
                sub={
                  <>
                    {kpis.overdue.bills} bills <span className="mx-1">·</span> Past due
                  </>
                }
              />
              <AmountTile
                tone="greenSoft"
                icon="coins"
                label="Available Credits"
                amount={money(kpis.credits.amount)}
                sub={kpis.credits.count + " credit note" + (kpis.credits.count === 1 ? "" : "s")}
              />
            </div>
          }
          tabs={<BillsTabs active="pay" canEnter={canEnter} canPay={canPay} vendorId={params.vendor ?? null} />}
        />
      </div>
    );
  }

  /* ── Bill List ─────────────────────────────────────────────────── */

  const [{ rows, kpis }, locations, currency] = await Promise.all([
    loadBillList(),
    listLocations(),
    companyCurrency(),
  ]);
  const status = STATUS_PARAM[(params.status ?? "all").toLowerCase()] ?? "all";
  const range: RangeKey =
    params.range === "all" || status !== "all" || params.vendor ? "all" : "thisMonth";

  return (
    <div className="space-y-[14px]">
      <BillsTitle subtitle="Manage vendor bills, payments, and credits" company={company} />
      <div>
        <BillsTabs active="list" canEnter={canEnter} canPay={canPay} vendorId={params.vendor ?? null} />
        <BillList
          key={status + "|" + range + "|" + (params.vendor ?? "")}
          rows={rows}
          kpis={kpis}
          locations={locations.map((l) => ({ id: l.id, name: l.name }))}
          initialStatus={status}
          initialRange={range}
          initialVendorId={params.vendor ?? null}
          canEnter={canEnter}
          canPay={canPay}
          canExport={can(PERM.REPORTS_EXPORT)}
          currency={currency}
          today={iso(new Date())}
        />
      </div>
    </div>
  );
}
