import { prisma } from "@/lib/db";
import { num, round2 } from "@/lib/money";

/**
 * Read-side figures for the Vendor Bills & Payments screen.
 *
 * Everything here is derived from the documents themselves — bills, bill
 * payments and supplier credits. Nothing is cached, so the tiles cannot
 * drift from the list underneath them.
 */

export interface BillsKpis {
  unpaid: { count: number; amount: number };
  dueSoon: { count: number; amount: number };
  overdue: { count: number; amount: number };
  credits: { count: number; amount: number };
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export async function getBillsKpis(): Promise<BillsKpis> {
  const today = startOfToday();
  const inSevenDays = new Date(today.getTime() + 7 * 86_400_000);

  const [openBills, credits] = await Promise.all([
    prisma.bill.findMany({
      where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, balanceDue: { gt: 0 } },
      select: { balanceDue: true, dueDate: true },
    }),
    prisma.vendorCredit.aggregate({
      where: { status: "OPEN", balanceRemaining: { gt: 0 } },
      _count: { _all: true },
      _sum: { balanceRemaining: true },
    }),
  ]);

  const out: BillsKpis = {
    unpaid: { count: 0, amount: 0 },
    dueSoon: { count: 0, amount: 0 },
    overdue: { count: 0, amount: 0 },
    credits: {
      count: credits._count._all,
      amount: round2(num(credits._sum.balanceRemaining)),
    },
  };

  for (const b of openBills) {
    const amount = num(b.balanceDue);
    out.unpaid.count += 1;
    out.unpaid.amount += amount;
    if (!b.dueDate) continue;
    if (b.dueDate < today) {
      out.overdue.count += 1;
      out.overdue.amount += amount;
    } else if (b.dueDate <= inSevenDays) {
      out.dueSoon.count += 1;
      out.dueSoon.amount += amount;
    }
  }
  out.unpaid.amount = round2(out.unpaid.amount);
  out.dueSoon.amount = round2(out.dueSoon.amount);
  out.overdue.amount = round2(out.overdue.amount);
  return out;
}

export interface VendorTransaction {
  key: string;
  /** ISO yyyy-mm-dd, so the client formats it without a timezone shift. */
  date: string;
  type: "Bill" | "Payment" | "Credit";
  refNo: string;
  href: string | null;
  /** Signed: bills raise what is owed, payments and credits lower it. */
  amount: number;
  balance: number;
}

export interface VendorPanelData {
  id: string;
  vendorNo: string;
  companyName: string;
  isActive: boolean;
  phone: string | null;
  email: string | null;
  address: string | null;
  ytdPurchases: number;
  openBalance: number;
  creditAvailable: number;
  transactions: VendorTransaction[];
  related: {
    purchaseOrders: number;
    receipts: number;
    openBills: number;
    vendorCredits: number;
  };
}

function iso(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

export async function loadVendorPanel(vendorId: string): Promise<VendorPanelData | null> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: {
      id: true,
      vendorNo: true,
      companyName: true,
      isActive: true,
      phone: true,
      email: true,
      address1: true,
      city: true,
      state: true,
      postalCode: true,
    },
  });
  if (!vendor) return null;

  const yearStart = new Date(new Date().getFullYear(), 0, 1);

  const [bills, payments, credits, poCount, receiptCount] = await Promise.all([
    prisma.bill.findMany({
      where: { vendorId, status: { not: "VOID" } },
      select: { id: true, billNo: true, billDate: true, total: true, balanceDue: true, status: true },
    }),
    prisma.billPayment.findMany({
      where: { vendorId },
      select: { id: true, paymentNo: true, referenceNo: true, paymentDate: true, amount: true },
    }),
    prisma.vendorCredit.findMany({
      where: { vendorId, status: { in: ["OPEN", "APPLIED"] } },
      select: {
        id: true,
        creditNo: true,
        creditDate: true,
        total: true,
        balanceRemaining: true,
        status: true,
      },
    }),
    prisma.purchaseOrder.count({ where: { vendorId } }),
    prisma.receipt.count({ where: { po: { vendorId } } }),
  ]);

  const rows: Omit<VendorTransaction, "balance">[] = [
    ...bills.map((b) => ({
      key: "b-" + b.id,
      date: iso(b.billDate),
      type: "Bill" as const,
      refNo: b.billNo,
      href: null,
      amount: num(b.total),
    })),
    ...payments.map((p) => ({
      key: "p-" + p.id,
      date: iso(p.paymentDate),
      type: "Payment" as const,
      refNo: p.referenceNo || p.paymentNo,
      href: null,
      amount: -num(p.amount),
    })),
    ...credits.map((c) => ({
      key: "c-" + c.id,
      date: iso(c.creditDate),
      type: "Credit" as const,
      refNo: c.creditNo,
      href: "/dashboard/vendor-credits/" + c.id,
      amount: -num(c.total),
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let running = 0;
  const withBalance: VendorTransaction[] = rows.map((r) => {
    running = round2(running + r.amount);
    return { ...r, balance: running };
  });

  const openBills = bills.filter((b) => num(b.balanceDue) > 0);

  return {
    id: vendor.id,
    vendorNo: vendor.vendorNo,
    companyName: vendor.companyName,
    isActive: vendor.isActive,
    phone: vendor.phone,
    email: vendor.email,
    address:
      [vendor.address1, [vendor.city, vendor.state].filter(Boolean).join(", "), vendor.postalCode]
        .filter(Boolean)
        .join("  ") || null,
    ytdPurchases: round2(
      bills.filter((b) => b.billDate >= yearStart).reduce((s, b) => s + num(b.total), 0),
    ),
    openBalance: round2(openBills.reduce((s, b) => s + num(b.balanceDue), 0)),
    creditAvailable: round2(
      credits
        .filter((c) => c.status === "OPEN")
        .reduce((s, c) => s + num(c.balanceRemaining), 0),
    ),
    // Newest first, and only as many as the panel can usefully show.
    transactions: withBalance.reverse().slice(0, 40),
    related: {
      purchaseOrders: poCount,
      receipts: receiptCount,
      openBills: openBills.length,
      vendorCredits: credits.length,
    },
  };
}
