import { prisma } from "@/lib/db";
import { getBillsKpis } from "@/lib/vendor-bills";
import { CountTile } from "@/components/purchasing/bills-kit";

/**
 * Server-side pieces of the Vendor Bills & Payments header that need the
 * database: the company name under the title, and the four payables tiles
 * shown on Enter Bill.
 */

export async function billsCompanyName(): Promise<string> {
  const company = await prisma.companySettings.findUnique({
    where: { id: "default" },
    select: { legalName: true },
  });
  return company?.legalName ?? "Gill Truck Parts";
}

export async function PayablesTiles({ canPay }: { canPay: boolean }) {
  const k = await getBillsKpis();
  // Pay Bills for people who can pay; the bill list, filtered, for everyone else.
  const pay = (due: "" | "week" | "overdue") =>
    canPay
      ? "/dashboard/bills?filter=unpaid" + (due ? "&due=" + due : "")
      : "/dashboard/bills?status=" + (due === "overdue" ? "overdue" : "unpaid");
  return (
    <div className="grid grid-cols-2 gap-[14px] xl:grid-cols-4">
      <CountTile tone="blue" icon="doc" label="Unpaid Bills" count={k.unpaid.count} amount={k.unpaid.amount} href={pay("")} />
      <CountTile
        tone="amber"
        icon="calendar"
        label="Bills Due"
        hint="(Next 7 Days)"
        count={k.dueSoon.count}
        amount={k.dueSoon.amount}
        href={pay("week")}
      />
      <CountTile
        tone="red"
        icon="alert"
        label="Overdue Bills"
        count={k.overdue.count}
        amount={k.overdue.amount}
        href={pay("overdue")}
      />
      <CountTile
        tone="green"
        icon="refresh"
        label="Vendor Credits"
        count={k.credits.count}
        amount={k.credits.amount}
        href="/dashboard/vendor-credits"
      />
    </div>
  );
}
