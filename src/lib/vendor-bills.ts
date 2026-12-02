import { prisma } from "@/lib/db";
import { num, round2 } from "@/lib/money";

/**
 * Read-side figures for the Vendor Bills & Payments workspace.
 *
 * Everything here is derived from the documents themselves: bills, bill
 * payments, supplier credits, receipts and purchase orders. Nothing is
 * cached, so the tiles cannot drift from the lists underneath them.
 *
 * Drafts are never part of what is owed. They appear in the bill list as
 * drafts and nowhere else.
 */

const OPEN_STATUSES = ["OPEN", "PARTIALLY_PAID"] as const;

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function iso(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

export type PaymentMethodCode = "CASH" | "CHECK" | "CREDIT_CARD" | "ACH" | "STORE_CREDIT" | "OTHER";

export function paymentMethodLabel(method: PaymentMethodCode | string | null | undefined): string {
  switch (method) {
    case "CHECK":
      return "Cheque";
    case "ACH":
      return "Bank Transfer";
    case "CREDIT_CARD":
      return "Credit Card";
    case "CASH":
      return "Cash";
    case "STORE_CREDIT":
      return "Credit";
    case "OTHER":
      return "Other";
    default:
      return "—";
  }
}

export async function companyCurrency(): Promise<string> {
  const s = await prisma.companySettings.findUnique({
    where: { id: "default" },
    select: { currencyCode: true },
  });
  return s?.currencyCode || "USD";
}

/* ═══════════════════════════════════════════════ Enter Bill tiles ═══ */

export interface BillsKpis {
  unpaid: { count: number; amount: number };
  dueSoon: { count: number; amount: number };
  overdue: { count: number; amount: number };
  credits: { count: number; amount: number };
}

export async function getBillsKpis(): Promise<BillsKpis> {
  const today = startOfToday();
  const inSevenDays = new Date(today.getTime() + 7 * 86_400_000);

  const [openBills, credits] = await Promise.all([
    prisma.bill.findMany({
      where: { status: { in: [...OPEN_STATUSES] }, balanceDue: { gt: 0 } },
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

/* ═════════════════════════════════════════════════ Pay Bills tiles ═══ */

export interface PayKpis {
  outstanding: { amount: number; bills: number; vendors: number };
  dueThisWeek: { amount: number; bills: number; from: string; to: string };
  overdue: { amount: number; bills: number };
  credits: { amount: number; count: number };
}

/** Monday to Sunday of the current week. */
function thisWeek(): { from: Date; to: Date } {
  const today = startOfToday();
  const dow = (today.getDay() + 6) % 7; // Monday = 0
  const from = new Date(today.getTime() - dow * 86_400_000);
  const to = new Date(from.getTime() + 6 * 86_400_000);
  return { from, to };
}

export async function getPayKpis(): Promise<PayKpis> {
  const today = startOfToday();
  const { from, to } = thisWeek();
  const endOfWeek = new Date(to.getTime() + 86_400_000 - 1);

  const [open, credits] = await Promise.all([
    prisma.bill.findMany({
      where: { status: { in: [...OPEN_STATUSES] }, balanceDue: { gt: 0 } },
      select: { balanceDue: true, dueDate: true, vendorId: true },
    }),
    prisma.vendorCredit.aggregate({
      where: { status: "OPEN", balanceRemaining: { gt: 0 } },
      _count: { _all: true },
      _sum: { balanceRemaining: true },
    }),
  ]);

  const out: PayKpis = {
    outstanding: { amount: 0, bills: open.length, vendors: new Set(open.map((b) => b.vendorId)).size },
    dueThisWeek: { amount: 0, bills: 0, from: iso(from), to: iso(to) },
    overdue: { amount: 0, bills: 0 },
    credits: { amount: round2(num(credits._sum.balanceRemaining)), count: credits._count._all },
  };
  for (const b of open) {
    const amount = num(b.balanceDue);
    out.outstanding.amount += amount;
    if (b.dueDate && b.dueDate < today) {
      out.overdue.amount += amount;
      out.overdue.bills += 1;
    }
    if (b.dueDate && b.dueDate >= from && b.dueDate <= endOfWeek) {
      out.dueThisWeek.amount += amount;
      out.dueThisWeek.bills += 1;
    }
  }
  out.outstanding.amount = round2(out.outstanding.amount);
  out.dueThisWeek.amount = round2(out.dueThisWeek.amount);
  out.overdue.amount = round2(out.overdue.amount);
  return out;
}

/* ═══════════════════════════════════════════════════════ Bill List ═══ */

export type BillStatusLabel =
  | "Draft"
  | "Open"
  | "Partially Paid"
  | "Paid"
  | "Overdue"
  | "Voided";

export interface BillListRow {
  id: string;
  billNo: string;
  vendorId: string;
  vendorName: string;
  poNumber: string | null;
  receiptNo: string | null;
  billDate: string;
  dueDate: string | null;
  status: BillStatusLabel;
  total: number;
  paid: number;
  balance: number;
  paymentMethod: string;
  locationId: string | null;
  attachments: number;
}

export interface BillListKpis {
  all: { count: number; amount: number };
  unpaid: { count: number; amount: number };
  overdue: { count: number; amount: number };
  paidThisMonth: { count: number; amount: number };
}

function statusLabel(
  status: string,
  balance: number,
  dueDate: Date | null,
  today: Date,
): BillStatusLabel {
  if (status === "DRAFT") return "Draft";
  if (status === "VOID") return "Voided";
  if (status === "PAID") return "Paid";
  if (balance > 0 && dueDate && dueDate < today) return "Overdue";
  if (status === "PARTIALLY_PAID") return "Partially Paid";
  return "Open";
}

export async function loadBillList(): Promise<{ rows: BillListRow[]; kpis: BillListKpis }> {
  const today = startOfToday();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

  const [bills, paidApps, creditApps] = await Promise.all([
    prisma.bill.findMany({
      orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
      take: 5000,
      include: {
        vendor: { select: { companyName: true } },
        po: { select: { poNumber: true } },
        receipt: { select: { receiptNo: true } },
        payments: {
          select: { billPayment: { select: { method: true, paymentDate: true } } },
        },
        vendorCreditApplications: { select: { id: true } },
        _count: { select: { attachments: true } },
      },
    }),
    prisma.billPaymentApplication.findMany({
      where: { billPayment: { paymentDate: { gte: monthStart } } },
      select: { billId: true, amount: true },
    }),
    prisma.vendorCreditApplication.findMany({
      where: { appliedAt: { gte: monthStart } },
      select: { billId: true, amount: true },
    }),
  ]);

  const rows: BillListRow[] = bills.map((b) => {
    const latest = [...b.payments]
      .map((p) => p.billPayment)
      .sort((x, y) => y.paymentDate.getTime() - x.paymentDate.getTime())[0];
    const method = latest
      ? paymentMethodLabel(latest.method)
      : b.vendorCreditApplications.length > 0
        ? "Credit"
        : "—";
    const balance = b.status === "DRAFT" ? num(b.total) : num(b.balanceDue);
    return {
      id: b.id,
      billNo: b.billNo,
      vendorId: b.vendorId,
      vendorName: b.vendor.companyName,
      poNumber: b.po?.poNumber ?? null,
      receiptNo: b.receipt?.receiptNo ?? null,
      billDate: iso(b.billDate),
      dueDate: b.dueDate ? iso(b.dueDate) : null,
      status: statusLabel(b.status, num(b.balanceDue), b.dueDate, today),
      total: num(b.total),
      paid: num(b.amountPaid),
      balance,
      paymentMethod: method,
      locationId: b.locationId,
      attachments: b._count.attachments,
    };
  });

  const live = bills.filter((b) => b.status !== "VOID" && b.status !== "DRAFT");
  const unpaid = live.filter((b) => num(b.balanceDue) > 0);
  const overdue = unpaid.filter((b) => b.dueDate && b.dueDate < today);
  const paidIds = new Set([...paidApps, ...creditApps].map((a) => a.billId));

  const kpis: BillListKpis = {
    all: {
      count: bills.filter((b) => b.status !== "VOID").length,
      amount: round2(live.reduce((s, b) => s + num(b.total), 0)),
    },
    unpaid: {
      count: unpaid.length,
      amount: round2(unpaid.reduce((s, b) => s + num(b.balanceDue), 0)),
    },
    overdue: {
      count: overdue.length,
      amount: round2(overdue.reduce((s, b) => s + num(b.balanceDue), 0)),
    },
    paidThisMonth: {
      count: paidIds.size,
      amount: round2([...paidApps, ...creditApps].reduce((s, a) => s + num(a.amount), 0)),
    },
  };

  return { rows, kpis };
}

/* ═════════════════════════════════════════════ Vendor Details panel ═══ */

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

function addressOf(v: {
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}): string | null {
  return (
    [v.address1, [v.city, v.state].filter(Boolean).join(", "), v.postalCode]
      .filter(Boolean)
      .join("  ") || null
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
      where: { vendorId, status: { notIn: ["VOID", "DRAFT"] } },
      select: { id: true, billNo: true, billDate: true, total: true, balanceDue: true },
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
      href: "/dashboard/bills/" + b.id,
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
    address: addressOf(vendor),
    ytdPurchases: round2(
      bills.filter((b) => b.billDate >= yearStart).reduce((s, b) => s + num(b.total), 0),
    ),
    openBalance: round2(openBills.reduce((s, b) => s + num(b.balanceDue), 0)),
    creditAvailable: round2(
      credits
        .filter((c) => c.status === "OPEN")
        .reduce((s, c) => s + num(c.balanceRemaining), 0),
    ),
    transactions: withBalance.reverse().slice(0, 40),
    related: {
      purchaseOrders: poCount,
      receipts: receiptCount,
      openBills: openBills.length,
      vendorCredits: credits.length,
    },
  };
}

/* ══════════════════════════════════════════════════ Vendor Activity ═══ */

export type ActivityType = "Bill" | "Payment" | "Credit" | "Receipt" | "Purchase Order";

export interface ActivityRow {
  key: string;
  date: string;
  type: ActivityType;
  refNo: string;
  href: string | null;
  description: string;
  locationId: string | null;
  /** Bills. */
  debit: number;
  /** Payments and credits. */
  credit: number;
  /** Owed after this row, in date order. */
  balance: number;
  status: string;
}

export interface VendorActivityData {
  vendor: {
    id: string;
    vendorNo: string;
    companyName: string;
    contactName: string | null;
    isActive: boolean;
    phone: string | null;
    email: string | null;
    address: string | null;
    creditLimit: number | null;
    preferredPaymentMethod: PaymentMethodCode | null;
    termsId: string | null;
    termsName: string | null;
  };
  tiles: {
    bills: { count: number; amount: number };
    payments: { count: number; amount: number };
    credits: { count: number; amount: number };
    outstanding: number;
  };
  /** Most frequent method actually used, for when none is set. */
  usualPaymentMethod: PaymentMethodCode | null;
  rows: ActivityRow[];
}

const PO_STATUS: Record<string, string> = {
  DRAFT: "Draft",
  OPEN: "Open",
  PARTIALLY_RECEIVED: "Partially Received",
  RECEIVED: "Received",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

export async function loadVendorActivity(vendorId: string): Promise<VendorActivityData | null> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    include: { terms: { select: { name: true } } },
  });
  if (!vendor) return null;

  const today = startOfToday();

  const [bills, payments, credits, receipts, pos] = await Promise.all([
    prisma.bill.findMany({
      where: { vendorId, status: { not: "DRAFT" } },
      include: { lines: { select: { description: true }, orderBy: { lineNo: "asc" }, take: 2 } },
    }),
    prisma.billPayment.findMany({
      where: { vendorId },
      include: { cheque: { select: { id: true, chequeNumber: true } } },
    }),
    prisma.vendorCredit.findMany({
      where: { vendorId, status: { not: "DRAFT" } },
      include: { bill: { select: { locationId: true } } },
    }),
    prisma.receipt.findMany({
      where: { po: { vendorId } },
      include: {
        po: { select: { poNumber: true, locationId: true } },
        lines: {
          take: 1,
          include: { poLine: { select: { description: true } } },
        },
      },
    }),
    prisma.purchaseOrder.findMany({
      where: { vendorId },
      include: { lines: { take: 1, select: { description: true } } },
    }),
  ]);

  // Which payments have cleared the bank: their bank-side journal line has
  // been ticked off on a reconciliation.
  const paymentRefIds = [
    ...payments.map((p) => p.id),
    ...payments.map((p) => p.cheque?.id).filter((x): x is string => !!x),
  ];
  const cleared = paymentRefIds.length
    ? await prisma.reconciliationItem.findMany({
        where: { journalLine: { entry: { referenceId: { in: paymentRefIds } } } },
        select: { journalLine: { select: { entry: { select: { referenceId: true } } } } },
      })
    : [];
  const clearedRefs = new Set(cleared.map((c) => c.journalLine.entry.referenceId));

  const rows: Omit<ActivityRow, "balance">[] = [];

  for (const b of bills) {
    const balance = num(b.balanceDue);
    const what = b.lines.map((l) => l.description).filter(Boolean).join(", ");
    rows.push({
      key: "b-" + b.id,
      date: iso(b.billDate),
      type: "Bill",
      refNo: b.billNo,
      href: "/dashboard/bills/" + b.id,
      description: b.memo || what || "Bill",
      locationId: b.locationId,
      debit: b.status === "VOID" ? 0 : num(b.total),
      credit: 0,
      status: statusLabel(b.status, balance, b.dueDate, today),
    });
  }
  for (const p of payments) {
    const ref = p.cheque ? String(p.cheque.chequeNumber) : p.referenceNo || p.paymentNo;
    rows.push({
      key: "p-" + p.id,
      date: iso(p.paymentDate),
      type: "Payment",
      refNo: ref,
      href: p.cheque ? "/dashboard/cheques/" + p.cheque.id : null,
      description:
        "Payment – " +
        paymentMethodLabel(p.method) +
        (p.method === "CHECK" && ref ? " #" + ref : "") +
        (p.memo ? " (" + p.memo + ")" : ""),
      locationId: p.locationId,
      debit: 0,
      credit: num(p.amount),
      status:
        clearedRefs.has(p.id) || (p.cheque && clearedRefs.has(p.cheque.id)) ? "Cleared" : "Issued",
    });
  }
  for (const c of credits) {
    rows.push({
      key: "c-" + c.id,
      date: iso(c.creditDate),
      type: "Credit",
      refNo: c.creditNo,
      href: "/dashboard/vendor-credits/" + c.id,
      description: "Credit – " + (c.memo || c.reason.replace(/_/g, " ").toLowerCase()),
      locationId: c.locationId ?? c.bill?.locationId ?? null,
      debit: 0,
      credit: c.status === "VOID" ? 0 : num(c.total),
      status: c.status === "VOID" ? "Void" : c.status === "APPLIED" ? "Applied" : "Open",
    });
  }
  for (const r of receipts) {
    const first = r.lines[0]?.poLine.description;
    rows.push({
      key: "r-" + r.id,
      date: iso(r.receivedDate),
      type: "Receipt",
      refNo: r.receiptNo,
      href: null,
      description: "Received – " + r.po.poNumber + (first ? " (" + first + ")" : ""),
      locationId: r.po.locationId,
      debit: 0,
      credit: 0,
      status: r.isBilled ? "Billed" : "Received",
    });
  }
  for (const po of pos) {
    const first = po.lines[0]?.description;
    rows.push({
      key: "o-" + po.id,
      date: iso(po.orderDate),
      type: "Purchase Order",
      refNo: po.poNumber,
      href: "/dashboard/purchase-orders/" + po.id,
      description: "PO" + (first ? " – " + first : ""),
      locationId: po.locationId,
      debit: 0,
      credit: 0,
      status: PO_STATUS[po.status] ?? po.status,
    });
  }

  // Date order, and within a day the document that creates the debt first.
  const typeOrder: Record<ActivityType, number> = {
    "Purchase Order": 0,
    Receipt: 1,
    Bill: 2,
    Credit: 3,
    Payment: 4,
  };
  rows.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : typeOrder[a.type] - typeOrder[b.type],
  );
  let running = 0;
  const withBalance: ActivityRow[] = rows.map((r) => {
    running = round2(running + r.debit - r.credit);
    return { ...r, balance: running };
  });

  const liveBills = bills.filter((b) => b.status !== "VOID");
  const liveCredits = credits.filter((c) => c.status !== "VOID");
  const methodCounts = new Map<string, number>();
  for (const p of payments) methodCounts.set(p.method, (methodCounts.get(p.method) ?? 0) + 1);
  const usual = [...methodCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const outstanding = round2(
    liveBills.reduce((s, b) => s + num(b.balanceDue), 0) -
      liveCredits
        .filter((c) => c.status === "OPEN")
        .reduce((s, c) => s + num(c.balanceRemaining), 0),
  );

  return {
    vendor: {
      id: vendor.id,
      vendorNo: vendor.vendorNo,
      companyName: vendor.companyName,
      contactName: vendor.contactName,
      isActive: vendor.isActive,
      phone: vendor.phone,
      email: vendor.email,
      address: addressOf(vendor),
      creditLimit: vendor.creditLimit === null ? null : num(vendor.creditLimit),
      preferredPaymentMethod: (vendor.preferredPaymentMethod as PaymentMethodCode | null) ?? null,
      termsId: vendor.termsId,
      termsName: vendor.terms?.name ?? null,
    },
    tiles: {
      bills: { count: liveBills.length, amount: round2(liveBills.reduce((s, b) => s + num(b.total), 0)) },
      payments: {
        count: payments.length,
        amount: round2(payments.reduce((s, p) => s + num(p.amount), 0)),
      },
      credits: {
        count: liveCredits.length,
        amount: round2(liveCredits.reduce((s, c) => s + num(c.total), 0)),
      },
      outstanding,
    },
    usualPaymentMethod: usual as PaymentMethodCode | null,
    rows: withBalance.reverse(),
  };
}
