import { PrismaClient } from "@prisma/client";
// Imported rather than re-listed: the whole point of the engine-account
// checks below is that this script and the application read the SAME
// constant, so a role added there is checked here without anyone saying so.
import { SYSTEM_ACCOUNTS } from "../src/lib/ledger-accounts";
import {
  buildBalanceSheet,
  buildProfitAndLoss,
  fiscalYearStart,
  netIncomeOf,
  sumsByAccount,
} from "../src/lib/financials";
const p = new PrismaClient();
const n = (x: any) => Number(x);
const round2 = (v: number) => Math.round(v * 100) / 100;

const inv = await p.invoice.findFirst({
  orderBy: { createdAt: "desc" },
  include: { lines: { orderBy: { lineNo: "asc" } }, customer: true, overrides: true },
});
if (!inv) throw new Error("no invoice");

console.log("=== INVOICE " + inv.invoiceNo + " ===");
console.log("customer:", inv.customer.companyName, "| status:", inv.status);
console.log("subtotal", n(inv.subtotal), "tax", n(inv.taxTotal), "total", n(inv.total), "cost", n(inv.costTotal));
for (const l of inv.lines) {
  console.log(`  L${l.lineNo} ${l.sku ?? "(manual " + l.itemType + ")"} qty=${n(l.quantity)} rate=${n(l.rate)} amt=${n(l.amount)} cost=${n(l.costAmount)} manual=${l.isManual} ovr=${l.priceOverrideId ? "YES" : "-"}`);
}

// Arithmetic re-check, independently of the app.
const sub = inv.lines.reduce((s, l) => s + n(l.amount), 0);
const taxBase = inv.lines.filter(l => l.isTaxable).reduce((s, l) => s + n(l.amount), 0);
const tax = Math.round(taxBase * n(inv.taxRate) * 100) / 100;
console.log("\nrecomputed: subtotal", sub.toFixed(2), "taxBase", taxBase.toFixed(2), "tax", tax.toFixed(2), "total", (sub + tax).toFixed(2));
console.log("CHECK totals match:", Math.abs(sub + tax - n(inv.total)) < 0.005 ? "OK" : "MISMATCH");

console.log("\n=== PRICE OVERRIDES ===");
for (const o of inv.overrides) {
  console.log(`  ${o.sku}: min ${n(o.minimumPrice)} -> sold ${n(o.approvedPrice)}, ${(n(o.discountPct)*100).toFixed(1)}% below, conceded ${n(o.concessionAmount)}, reason: ${o.reason}`);
}

console.log("\n=== JOURNAL ENTRY ===");
const entries = await p.journalEntry.findMany({
  where: { invoiceId: inv.id },
  include: { lines: { include: { account: true }, orderBy: { lineNo: "asc" } } },
});
for (const e of entries) {
  console.log(` ${e.entryNo} (${e.source})`);
  let d = 0, c = 0;
  for (const l of e.lines) {
    d += n(l.debit); c += n(l.credit);
    console.log(`   ${l.account.number} ${l.account.name.padEnd(28)} DR ${n(l.debit).toFixed(2).padStart(10)}  CR ${n(l.credit).toFixed(2).padStart(10)}`);
  }
  console.log(`   ${"".padEnd(33)} == ${d.toFixed(2).padStart(10)}  == ${c.toFixed(2).padStart(10)}`);
  console.log("   CHECK balanced:", Math.abs(d - c) < 0.005 ? "OK" : "UNBALANCED");
  console.log("   CHECK AR debit equals invoice total:",
    Math.abs(n(e.lines.find(l => l.account.number === "1200")?.debit ?? 0) - n(inv.total)) < 0.005 ? "OK" : "MISMATCH");
}

console.log("\n=== INVENTORY MOVEMENTS for this invoice ===");
const mv = await p.inventoryMovement.findMany({
  where: { referenceId: inv.id },
  include: { product: { select: { sku: true, quantityOnHand: true } } },
});
for (const m of mv) {
  console.log(`  ${m.product.sku}: ${m.type} qty ${n(m.quantity)} -> balanceAfter ${n(m.balanceAfter)} (now ${n(m.product.quantityOnHand)})`);
}
const manualLines = inv.lines.filter(l => l.isManual);
console.log("CHECK manual/labor lines created no stock movement:",
  mv.length === inv.lines.filter(l => l.itemType === "INVENTORY" && l.productId).length ? "OK" : "WRONG",
  `(${manualLines.length} manual line(s), ${mv.length} movement(s))`);

console.log("\n=== TRIAL BALANCE (all accounts) ===");
const accts = await p.account.findMany({ where: { NOT: { balance: 0 } }, orderBy: { number: "asc" } });
let dr = 0, cr = 0;
for (const a of accts) {
  const debitNormal = ["ASSET","EXPENSE","COST_OF_GOODS_SOLD","OTHER_EXPENSE"].includes(a.type);
  const bal = n(a.balance);
  if (debitNormal) dr += bal; else cr += bal;
  console.log(`  ${a.number} ${a.name.padEnd(30)} ${debitNormal ? "DR" : "CR"} ${bal.toFixed(2).padStart(12)}`);
}
console.log(`  TOTAL DR ${dr.toFixed(2)}  /  TOTAL CR ${cr.toFixed(2)}`);
console.log("CHECK trial balance:", Math.abs(dr - cr) < 0.005 ? "OK (balanced)" : "OUT OF BALANCE by " + (dr-cr).toFixed(2));

console.log("\n=== AUDIT TRAIL (last 12) ===");
const logs = await p.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 12 });
for (const l of logs) {
  console.log(`  [${l.isSensitive ? "!" : " "}] ${l.action.padEnd(26)} ${l.roleCode ?? "-"} :: ${l.summary.slice(0, 120)}`);
}
// Query by action rather than scanning the last N rows: a busy day pushes
// override entries out of any fixed window, which would make this check
// report a false failure.
const [deniedCount, approvedCount, overrideCount] = await Promise.all([
  p.auditLog.count({ where: { action: "PRICE_OVERRIDE_DENIED" } }),
  p.auditLog.count({ where: { action: "PRICE_OVERRIDE_APPROVED" } }),
  p.priceOverride.count(),
]);
console.log("\nCHECK rejected override attempts logged:", deniedCount > 0 ? "OK (" + deniedCount + ")" : "NONE RECORDED");
console.log("CHECK approved overrides logged:", approvedCount > 0 ? "OK (" + approvedCount + ")" : "NONE RECORDED");
console.log("CHECK every PriceOverride row has an approval log:",
  overrideCount === 0 ? "n/a (no overrides)" : approvedCount >= overrideCount ? "OK" : "MISMATCH " + overrideCount + " rows vs " + approvedCount + " logs");


/* ═══════════════════════════ CHEQUES & DISBURSEMENTS ═══════════════════ */

console.log("\n=== CHEQUES ===");
const cheques = await p.cheque.findMany({
  orderBy: [{ bankAccountId: "asc" }, { chequeNumber: "asc" }],
  include: {
    lines: true,
    bankAccount: { include: { account: true } },
  },
});

if (cheques.length === 0) {
  console.log("  (none written)");
} else {
  for (const c of cheques) {
    const lineSum = c.lines.reduce((s, l) => s + n(l.total), 0);
    console.log(
      `  #${String(c.chequeNumber).padEnd(6)} ${c.status.padEnd(8)} ${c.payeeName.slice(0, 30).padEnd(31)} ${n(c.amount).toFixed(2).padStart(11)}  (${c.lines.length} line${c.lines.length === 1 ? "" : "s"} = ${lineSum.toFixed(2)})`,
    );
  }

  // 1. Each cheque's face value must equal the sum of its stub lines. If
  //    these disagree the stub is lying about what the payment covers.
  const faceMismatches = cheques.filter(
    (c) => Math.abs(c.lines.reduce((s, l) => s + n(l.total), 0) - n(c.amount)) >= 0.005,
  );
  console.log(
    "CHECK cheque face value equals its stub lines:",
    faceMismatches.length === 0
      ? "OK (" + cheques.length + " cheques)"
      : "MISMATCH on #" + faceMismatches.map((c) => c.chequeNumber).join(", "),
  );

  // 2. Every posted cheque must carry a journal entry whose credit to the
  //    bank equals the cheque. A printed cheque with no posting is money
  //    that left the building without touching the books.
  const printed = cheques.filter((c) => c.status === "PRINTED");
  const unposted = printed.filter((c) => !c.journalEntryId);
  console.log(
    "CHECK every printed cheque is posted:",
    unposted.length === 0
      ? "OK (" + printed.length + " printed)"
      : "UNPOSTED #" + unposted.map((c) => c.chequeNumber).join(", "),
  );

  let bankCreditOk = true;
  for (const c of printed) {
    if (!c.journalEntryId) continue;
    const je = await p.journalEntry.findUnique({
      where: { id: c.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    if (!je) { bankCreditOk = false; continue; }
    const bankCredit = je.lines
      .filter((l) => l.accountId === c.bankAccount.accountId)
      .reduce((s, l) => s + n(l.credit), 0);
    if (Math.abs(bankCredit - n(c.amount)) >= 0.005) {
      bankCreditOk = false;
      console.log(
        `    #${c.chequeNumber}: bank credited ${bankCredit.toFixed(2)} but cheque is ${n(c.amount).toFixed(2)}`,
      );
    }
  }
  console.log("CHECK each posting credits the bank by the cheque amount:", bankCreditOk ? "OK" : "MISMATCH");

  // 3. A cheque number must be unique per chequebook INCLUDING voids: a
  //    reissued number makes the register unauditable.
  const seen = new Map<string, number>();
  let reused: string[] = [];
  for (const c of cheques) {
    const key = c.bankAccountId + "#" + c.chequeNumber;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key)! > 1) reused.push(String(c.chequeNumber));
  }
  console.log(
    "CHECK no cheque number is reused (voids included):",
    reused.length === 0 ? "OK" : "REUSED " + reused.join(", "),
  );

  // 4. A void must have reversed its posting: the two entries net to zero.
  const voided = cheques.filter((c) => c.status === "VOID" && c.journalEntryId);
  let voidsOk = true;
  for (const c of voided) {
    const reversal = await p.journalEntry.findFirst({
      where: { reversesId: c.journalEntryId },
    });
    if (!reversal) {
      voidsOk = false;
      console.log(`    #${c.chequeNumber}: voided but its posting was never reversed`);
    }
  }
  console.log(
    "CHECK every voided cheque reversed its posting:",
    voided.length === 0 ? "n/a (none voided)" : voidsOk ? "OK (" + voided.length + ")" : "MISSING REVERSAL",
  );
}

/* ── subledger vs control account ──────────────────────────────────────── */

console.log("\n=== A/P AND PAYROLL RECONCILIATION ===");

// Accounts Payable: the control account must equal what the bills say is
// outstanding. Same discipline as the inventory valuation check.
const openBills = await p.bill.findMany({
  // A draft has posted nothing, so it owes nothing.
  where: { status: { notIn: ["VOID", "DRAFT"] } },
  select: { balanceDue: true },
});
const billsOutstanding = openBills.reduce((s, b) => s + n(b.balanceDue), 0);
// Unapplied supplier credits are part of A/P too: the shop holds a credit
// it has not yet set against a bill, so the control account is lower than
// the bills alone by exactly that much.
const openVendorCredits = await p.vendorCredit.findMany({
  where: { status: { in: ["OPEN", "APPLIED"] } },
  select: { balanceRemaining: true },
});
const unappliedVendorCredits = openVendorCredits.reduce(
  (s, v) => s + n(v.balanceRemaining), 0,
);
const apAccount = await p.account.findUnique({ where: { number: "2000" } });
const apBalance = apAccount ? n(apAccount.balance) : 0;
console.log("  bills outstanding      ", billsOutstanding.toFixed(2).padStart(12));
console.log("  unapplied supplier credits -", unappliedVendorCredits.toFixed(2).padStart(7));
console.log("  = net payable          ", (billsOutstanding - unappliedVendorCredits).toFixed(2).padStart(12));
console.log("  2000 Accounts Payable  ", apBalance.toFixed(2).padStart(12));
console.log(
  "CHECK A/P agrees with bills less unapplied supplier credits:",
  Math.abs(billsOutstanding - unappliedVendorCredits - apBalance) < 0.005
    ? "OK"
    : "DRIFT of " + (billsOutstanding - unappliedVendorCredits - apBalance).toFixed(2),
);

// Accrued Payroll: same idea against PayrollEntry.
const payroll = await p.payrollEntry.findMany({ select: { balanceDue: true } });
const payrollOutstanding = payroll.reduce((s, e) => s + n(e.balanceDue), 0);
const accruedAccount = await p.account.findUnique({ where: { number: "2300" } });
const accruedBalance = accruedAccount ? n(accruedAccount.balance) : 0;
console.log("  payroll outstanding    ", payrollOutstanding.toFixed(2).padStart(12));
console.log("  2300 Accrued Payroll   ", accruedBalance.toFixed(2).padStart(12));
console.log(
  "CHECK Accrued Payroll agrees with the payroll subledger:",
  Math.abs(payrollOutstanding - accruedBalance) < 0.005
    ? "OK"
    : "DRIFT of " + (payrollOutstanding - accruedBalance).toFixed(2),
);

// Each bill's amountPaid must equal what has actually been applied to it.
const billsWithApps = await p.bill.findMany({
  include: { payments: true },
});
const applicationDrift = billsWithApps.filter((b) => {
  const applied = b.payments.reduce((s, a) => s + n(a.amount), 0);
  return Math.abs(applied - n(b.amountPaid)) >= 0.005;
});
console.log(
  "CHECK each bill's amountPaid equals its applied payments:",
  applicationDrift.length === 0
    ? "OK (" + billsWithApps.length + " bills)"
    : "DRIFT on " + applicationDrift.map((b) => b.billNo).join(", "),
);

// Each bill's lines and tax must add up to what it says it totals, or a
// bill could owe a figure no line supports.
const billsWithLines = await p.bill.findMany({
  where: { status: { not: "VOID" } },
  include: { lines: { select: { amount: true, taxAmount: true } } },
});
const arithmeticDrift = billsWithLines.filter((b) => {
  const sub = b.lines.reduce((s, l) => s + n(l.amount), 0);
  const tax = b.lines.reduce((s, l) => s + n(l.taxAmount), 0);
  return (
    Math.abs(sub - n(b.subtotal)) >= 0.005 ||
    Math.abs(tax - n(b.taxTotal)) >= 0.005 ||
    Math.abs(n(b.subtotal) + n(b.taxTotal) - n(b.total)) >= 0.005
  );
});
console.log(
  "CHECK each bill's lines and tax add up to its total:",
  arithmeticDrift.length === 0
    ? "OK (" + billsWithLines.length + " bills)"
    : "DRIFT on " + arithmeticDrift.map((b) => b.billNo).join(", "),
);

// A draft has posted nothing: no balance due and no journal entry.
const draftLeaks = await p.bill.findMany({
  where: {
    status: "DRAFT",
    OR: [{ balanceDue: { not: 0 } }, { amountPaid: { not: 0 } }, { journalEntries: { some: {} } }],
  },
  select: { billNo: true },
});
console.log(
  "CHECK draft bills have posted nothing:",
  draftLeaks.length === 0 ? "OK" : "LEAK on " + draftLeaks.map((b) => b.billNo).join(", "),
);


/* ═══════════════════════════ RETURNS, CREDITS & CORES ═════════════════ */

console.log("\n=== CREDIT MEMOS ===");
const memos = await p.creditMemo.findMany({
  orderBy: { creditMemoNo: "asc" },
  include: { lines: true, applications: true, customer: true, invoice: true },
});

if (memos.length === 0) {
  console.log("  (none raised)");
} else {
  for (const m of memos) {
    const lineSum = m.lines.reduce((s, l) => s + n(l.amount), 0);
    const scrapped = m.lines.filter((l) => l.itemType === "INVENTORY" && !l.restock).length;
    console.log(
      `  ${m.creditMemoNo} ${m.status.padEnd(9)} ${m.customer.companyName.slice(0,26).padEnd(27)} ${n(m.total).toFixed(2).padStart(10)}  (lines ${lineSum.toFixed(2)}${scrapped ? ", " + scrapped + " scrapped" : ""})`,
    );
  }

  // 1. Face value must equal its lines plus tax.
  const faceDrift = memos.filter((m) => {
    const lineSum = m.lines.reduce((s, l) => s + n(l.amount), 0);
    return Math.abs(lineSum + n(m.taxTotal) - n(m.total)) >= 0.005;
  });
  console.log(
    "CHECK credit total equals its lines plus tax:",
    faceDrift.length === 0 ? "OK (" + memos.length + ")" : "MISMATCH on " + faceDrift.map((m) => m.creditMemoNo).join(", "),
  );

  // 2. Every posted credit must carry a balanced journal entry.
  const postedMemos = memos.filter((m) => m.postedAt && m.status !== "VOID");
  let postingOk = true;
  for (const m of postedMemos) {
    const je = await p.journalEntry.findFirst({
      where: { creditMemoId: m.id, isReversal: false },
      include: { lines: true },
    });
    if (!je) {
      postingOk = false;
      console.log(`    ${m.creditMemoNo}: posted but has no journal entry`);
      continue;
    }
    const dr = je.lines.reduce((s, l) => s + n(l.debit), 0);
    const cr = je.lines.reduce((s, l) => s + n(l.credit), 0);
    if (Math.abs(dr - cr) >= 0.005) {
      postingOk = false;
      console.log(`    ${m.creditMemoNo}: entry does not balance`);
    }
  }
  console.log(
    "CHECK every posted credit has a balanced posting:",
    postingOk ? "OK (" + postedMemos.length + ")" : "PROBLEM",
  );

  // 3. amountApplied must equal what was actually applied.
  const applyDrift = memos.filter((m) => {
    const applied = m.applications.reduce((s, a) => s + n(a.amount), 0);
    return Math.abs(applied - n(m.amountApplied)) >= 0.005;
  });
  console.log(
    "CHECK each credit's amountApplied equals its applications:",
    applyDrift.length === 0 ? "OK" : "DRIFT on " + applyDrift.map((m) => m.creditMemoNo).join(", "),
  );

  // 4. A credit cannot be worth more than what remains plus what was used.
  const splitDrift = memos.filter(
    (m) =>
      m.status !== "VOID" &&
      Math.abs(n(m.amountApplied) + n(m.balanceRemaining) - n(m.total)) >= 0.005,
  );
  console.log(
    "CHECK applied + remaining equals the credit total:",
    splitDrift.length === 0 ? "OK" : "DRIFT on " + splitDrift.map((m) => m.creditMemoNo).join(", "),
  );

  // 5. The control that stops a shop giving back more than it sold.
  const byInvoice = new Map<string, number>();
  for (const m of memos) {
    if (!m.invoiceId || m.status === "VOID" || m.status === "DRAFT") continue;
    byInvoice.set(m.invoiceId, (byInvoice.get(m.invoiceId) ?? 0) + n(m.total));
  }
  const overCredited: string[] = [];
  for (const [invoiceId, credited] of byInvoice) {
    const inv = await p.invoice.findUnique({ where: { id: invoiceId } });
    if (inv && credited > n(inv.total) + 0.005) {
      overCredited.push(inv.invoiceNo + " (" + credited.toFixed(2) + " vs " + n(inv.total).toFixed(2) + ")");
    }
  }
  console.log(
    "CHECK no invoice is credited for more than it was:",
    overCredited.length === 0 ? "OK (" + byInvoice.size + " credited)" : "OVER-CREDITED " + overCredited.join(", "),
  );
}

console.log("\n=== CORE DEPOSITS ===");
const coreDeposits = await p.coreDeposit.findMany({
  include: { product: true, customer: true },
});
if (coreDeposits.length === 0) {
  console.log("  (none)");
} else {
  const outstanding = coreDeposits.filter((d) => d.status === "OUTSTANDING");
  const held = outstanding.reduce((s, d) => s + (n(d.totalCharge) - n(d.amountCredited)), 0);
  console.log(
    "  " + coreDeposits.length + " deposits, " + outstanding.length +
    " outstanding, " + held.toFixed(2) + " still held",
  );

  // A customer cannot return more cores than were charged, nor be credited
  // more than the deposit taken.
  const overReturned = coreDeposits.filter(
    (d) => n(d.quantityReturned) > n(d.quantity) + 0.0005,
  );
  console.log(
    "CHECK no core is returned more times than it was charged:",
    overReturned.length === 0 ? "OK" : "OVER-RETURNED " + overReturned.map((d) => d.product.sku).join(", "),
  );

  const overCredited2 = coreDeposits.filter(
    (d) => n(d.amountCredited) > n(d.totalCharge) + 0.005,
  );
  console.log(
    "CHECK no core deposit is credited beyond what was charged:",
    overCredited2.length === 0 ? "OK" : "OVER-CREDITED " + overCredited2.map((d) => d.product.sku).join(", "),
  );

  // A deposit marked RETURNED must actually have come back.
  const badStatus = coreDeposits.filter(
    (d) => d.status === "RETURNED" && n(d.quantityReturned) < n(d.quantity) - 0.0005,
  );
  console.log(
    "CHECK every RETURNED deposit really came back in full:",
    badStatus.length === 0 ? "OK" : "WRONG STATUS on " + badStatus.map((d) => d.product.sku).join(", "),
  );
}

/* ── A/R control vs its subledger ──────────────────────────────────── */

console.log("\n=== A/R RECONCILIATION ===");
const liveInvoices = await p.invoice.findMany({
  where: { status: { not: "VOID" } },
  select: { balanceDue: true },
});
const invoicesOutstanding = liveInvoices.reduce((s, i) => s + n(i.balanceDue), 0);
const unappliedCredits = memos
  .filter((m) => m.status === "OPEN" || m.status === "APPLIED")
  .reduce((s, m) => s + n(m.balanceRemaining), 0);
// A payment taken but not yet applied to an invoice sits in A/R the same
// way an unapplied credit does. Leaving it out of this formula makes the
// control account look wrong whenever a customer pays on account.
const customerPayments = await p.customerPayment.findMany({
  select: { unapplied: true },
});
const unappliedPayments = customerPayments.reduce((s, x) => s + n(x.unapplied), 0);
const arAccount = await p.account.findUnique({ where: { number: "1200" } });
const arBalance = arAccount ? n(arAccount.balance) : 0;

const netReceivable = invoicesOutstanding - unappliedCredits - unappliedPayments;
console.log("  invoices outstanding   ", invoicesOutstanding.toFixed(2).padStart(12));
console.log("  unapplied credits     -", unappliedCredits.toFixed(2).padStart(11));
console.log("  unapplied payments    -", unappliedPayments.toFixed(2).padStart(11));
console.log("  = net receivable       ", netReceivable.toFixed(2).padStart(12));
console.log("  1200 Accounts Receivable", arBalance.toFixed(2).padStart(11));
console.log(
  "CHECK A/R agrees with invoices less unapplied credits and payments:",
  Math.abs(netReceivable - arBalance) < 0.005
    ? "OK"
    : "DRIFT of " + (netReceivable - arBalance).toFixed(2),
);


/* ═══════════════════════════════ WARRANTY ═════════════════════════════ */

console.log("\n=== WARRANTY CLAIMS ===");
const claims = await p.warrantyClaim.findMany({
  include: { creditMemo: true, product: true, customer: true },
});

if (claims.length === 0) {
  console.log("  (none)");
} else {
  const creditedOut = claims.reduce((s, c) => s + n(c.creditMemo?.total ?? 0), 0);
  const expectedBack = claims
    .filter((c) => c.status !== "DENIED")
    .reduce((s, c) => s + n(c.vendorCreditExpected), 0);
  console.log(
    "  " + claims.length + " claims · credited out " + creditedOut.toFixed(2) +
    " · expected back " + expectedBack.toFixed(2) +
    " · net exposure " + (creditedOut - expectedBack).toFixed(2),
  );

  // 1. A claim settled by credit must actually have one, and a denied
  //    claim must not. Either way round is a customer ringing up about
  //    money that did or did not arrive.
  const missingCredit = claims.filter(
    (c) => c.resolution === "CREDIT" && c.status === "CLOSED" && !c.creditMemoId,
  );
  console.log(
    "CHECK every claim resolved by credit has one:",
    missingCredit.length === 0 ? "OK" : "MISSING on " + missingCredit.map((c) => c.claimNo).join(", "),
  );

  const deniedButCredited = claims.filter((c) => c.status === "DENIED" && c.creditMemoId);
  console.log(
    "CHECK no denied claim carries a credit:",
    deniedButCredited.length === 0 ? "OK" : "CREDITED " + deniedButCredited.map((c) => c.claimNo).join(", "),
  );

  // 2. One live claim per sold line, or a part gets credited twice.
  const live = claims.filter((c) => c.status !== "DENIED");
  const perLine = new Map<string, string[]>();
  for (const c of live) {
    perLine.set(c.invoiceLineId, [...(perLine.get(c.invoiceLineId) ?? []), c.claimNo]);
  }
  const doubled = [...perLine.entries()].filter(([, v]) => v.length > 1);
  console.log(
    "CHECK one live claim per sold line:",
    doubled.length === 0 ? "OK (" + perLine.size + " lines)" : "DOUBLED " + doubled.map(([, v]) => v.join("+")).join(", "),
  );

  // 3. A claim's credit must be for the same customer and sale.
  const mismatched = claims.filter(
    (c) =>
      c.creditMemo &&
      (c.creditMemo.customerId !== c.customerId || c.creditMemo.invoiceId !== c.invoiceId),
  );
  console.log(
    "CHECK each warranty credit matches its claim's customer and sale:",
    mismatched.length === 0 ? "OK" : "MISMATCH on " + mismatched.map((c) => c.claimNo).join(", "),
  );

  // 4. The supplier side is an expectation, never a posting. Nothing in
  //    the ledger may reference a warranty claim.
  const strayPostings = await p.journalEntry.count({
    where: { referenceType: "WarrantyClaim" },
  });
  console.log(
    "CHECK no journal entry was posted for a warranty expectation:",
    strayPostings === 0 ? "OK" : "FOUND " + strayPostings + " — a supplier promise was booked as money",
  );
}


/* ═══════════════════ SUPPLIER CREDITS & DEPOSITS ══════════════════════ */

console.log("\n=== SUPPLIER CREDITS ===");
const vcs = await p.vendorCredit.findMany({
  include: { lines: true, applications: true, vendor: true },
});
if (vcs.length === 0) {
  console.log("  (none)");
} else {
  for (const v of vcs) {
    const lineSum = v.lines.reduce((s, l) => s + n(l.amount), 0);
    const stockBack = v.lines.filter((l) => l.returnsStock).length;
    console.log(
      `  ${v.creditNo} ${v.status.padEnd(8)} ${v.vendor.companyName.slice(0,26).padEnd(27)} ${n(v.total).toFixed(2).padStart(10)}  (lines ${lineSum.toFixed(2)}, ${stockBack} stock)`,
    );
  }

  const faceDrift = vcs.filter(
    (v) => Math.abs(v.lines.reduce((s, l) => s + n(l.amount), 0) - n(v.total)) >= 0.005,
  );
  console.log(
    "CHECK supplier credit total equals its lines:",
    faceDrift.length === 0 ? "OK (" + vcs.length + ")" : "MISMATCH on " + faceDrift.map((v) => v.creditNo).join(", "),
  );

  const applyDrift = vcs.filter((v) => {
    const applied = v.applications.reduce((s, a) => s + n(a.amount), 0);
    return Math.abs(applied - n(v.amountApplied)) >= 0.005;
  });
  console.log(
    "CHECK each supplier credit's applied equals its applications:",
    applyDrift.length === 0 ? "OK" : "DRIFT on " + applyDrift.map((v) => v.creditNo).join(", "),
  );

  const splitDrift = vcs.filter(
    (v) => v.status !== "VOID" &&
      Math.abs(n(v.amountApplied) + n(v.balanceRemaining) - n(v.total)) >= 0.005,
  );
  console.log(
    "CHECK applied + remaining equals the supplier credit total:",
    splitDrift.length === 0 ? "OK" : "DRIFT on " + splitDrift.map((v) => v.creditNo).join(", "),
  );

  // Every posted credit must have a balanced entry.
  let vcPostingOk = true;
  for (const v of vcs.filter((x) => x.postedAt && x.status !== "VOID")) {
    const je = await p.journalEntry.findFirst({
      where: { vendorCreditId: v.id, isReversal: false },
      include: { lines: true },
    });
    if (!je) { vcPostingOk = false; console.log(`    ${v.creditNo}: posted with no entry`); continue; }
    const dr = je.lines.reduce((s, l) => s + n(l.debit), 0);
    const cr = je.lines.reduce((s, l) => s + n(l.credit), 0);
    if (Math.abs(dr - cr) >= 0.005) { vcPostingOk = false; console.log(`    ${v.creditNo}: unbalanced`); }
  }
  console.log("CHECK every posted supplier credit has a balanced posting:", vcPostingOk ? "OK" : "PROBLEM");
}

console.log("\n=== DEPOSITS & UNDEPOSITED FUNDS ===");
const deposits = await p.deposit.findMany({ include: { payments: true, account: true } });
const undepAccount = await p.account.findUnique({ where: { number: "1100" } });
const undepBalance = undepAccount ? n(undepAccount.balance) : 0;

// What is still sitting in Undeposited Funds, per the payment records.
const awaiting = undepAccount
  ? await p.customerPayment.findMany({
      where: { depositAccountId: undepAccount.id, depositId: null },
      select: { amount: true },
    })
  : [];
const awaitingTotal = awaiting.reduce((s, x) => s + n(x.amount), 0);

console.log("  " + deposits.length + " deposits · " + awaiting.length + " payments awaiting banking");
console.log("  payments awaiting    ", awaitingTotal.toFixed(2).padStart(12));
console.log("  1100 Undeposited Funds", undepBalance.toFixed(2).padStart(11));
console.log(
  "CHECK Undeposited Funds equals the payments not yet banked:",
  Math.abs(awaitingTotal - undepBalance) < 0.005
    ? "OK"
    : "DRIFT of " + (awaitingTotal - undepBalance).toFixed(2),
);

if (deposits.length > 0) {
  // A deposit must equal the payments on it.
  const depDrift = deposits.filter((d) => {
    if (d.status === "VOID") return false;
    const paid = d.payments.reduce((s, x) => s + n(x.amount), 0);
    return Math.abs(paid - n(d.total)) >= 0.005;
  });
  console.log(
    "CHECK each deposit equals the payments on it:",
    depDrift.length === 0 ? "OK (" + deposits.length + ")" : "DRIFT on " + depDrift.map((d) => d.depositNo).join(", "),
  );

  // A voided deposit must hold no payments — they were released.
  const voidWithPayments = deposits.filter(
    (d) => d.status === "VOID" && d.payments.length > 0,
  );
  console.log(
    "CHECK a voided deposit released its payments:",
    voidWithPayments.length === 0 ? "OK" : "STILL HELD on " + voidWithPayments.map((d) => d.depositNo).join(", "),
  );

  // No payment may sit on two deposits — that is banking it twice.
  const banked = await p.customerPayment.findMany({
    where: { depositId: { not: null } },
    select: { paymentNo: true, depositId: true },
  });
  console.log(
    "CHECK no payment is on more than one deposit:",
    new Set(banked.map((x) => x.paymentNo)).size === banked.length ? "OK (" + banked.length + " banked)" : "DOUBLE BANKED",
  );
}


/* ══════════════════ MULTI-JURISDICTION SALES TAX ══════════════════════ */

console.log("\n=== SALES TAX BY AUTHORITY ===");

const taxComponents = await p.taxComponent.findMany({ include: { taxCode: true } });
if (taxComponents.length === 0) {
  console.log("  (no jurisdiction components configured)");
} else {
  // A code's components must sum to the rate the code charges, or every
  // invoice is split across authorities in the wrong proportions.
  const codes = await p.taxCode.findMany({ include: { components: true } });
  const rateDrift = codes.filter((c) => {
    if (c.components.length === 0) return false;
    const summed = c.components.reduce((s, x) => s + n(x.rate), 0);
    return Math.abs(summed - n(c.rate)) > 1e-6;
  });
  for (const c of codes.filter((x) => x.components.length > 0)) {
    const summed = c.components.reduce((s, x) => s + n(x.rate), 0);
    console.log(
      `  ${c.code.padEnd(12)} ${(n(c.rate) * 100).toFixed(3)}% = ` +
      c.components.map((x) => (n(x.rate) * 100).toFixed(3) + "% " + x.authority).join(" + "),
    );
  }
  console.log(
    "CHECK each tax code's components sum to its own rate:",
    rateDrift.length === 0 ? "OK" : "DRIFT on " + rateDrift.map((c) => c.code).join(", "),
  );
}

const docTaxLines = await p.documentTaxLine.findMany();
if (docTaxLines.length === 0) {
  console.log("  (no documents have been split yet)");
} else {
  // The split must reconstruct the tax actually charged, per document.
  // A cent of drift is a cent remitted to an authority that the customer
  // was never charged.
  const byInvoice = new Map<string, number>();
  const byCredit = new Map<string, number>();
  for (const l of docTaxLines) {
    if (l.invoiceId) byInvoice.set(l.invoiceId, (byInvoice.get(l.invoiceId) ?? 0) + n(l.amount));
    if (l.creditMemoId) byCredit.set(l.creditMemoId, (byCredit.get(l.creditMemoId) ?? 0) + n(l.amount));
  }

  const invDrift: string[] = [];
  for (const [id, summed] of byInvoice) {
    const inv = await p.invoice.findUnique({ where: { id }, select: { invoiceNo: true, taxTotal: true } });
    if (inv && Math.abs(summed - n(inv.taxTotal)) >= 0.005) {
      invDrift.push(inv.invoiceNo + " (" + summed.toFixed(2) + " vs " + n(inv.taxTotal).toFixed(2) + ")");
    }
  }
  console.log(
    "CHECK each invoice's authority split sums to its tax:",
    invDrift.length === 0 ? "OK (" + byInvoice.size + " invoices)" : "DRIFT on " + invDrift.join(", "),
  );

  const cmDrift: string[] = [];
  for (const [id, summed] of byCredit) {
    const cm = await p.creditMemo.findUnique({ where: { id }, select: { creditMemoNo: true, taxTotal: true } });
    // Credit lines are stored negative; compare magnitudes.
    if (cm && Math.abs(Math.abs(summed) - n(cm.taxTotal)) >= 0.005) {
      cmDrift.push(cm.creditMemoNo + " (" + summed.toFixed(2) + " vs " + n(cm.taxTotal).toFixed(2) + ")");
    }
  }
  console.log(
    "CHECK each credit's authority split sums to its tax:",
    cmDrift.length === 0 ? "OK (" + byCredit.size + " credits)" : "DRIFT on " + cmDrift.join(", "),
  );

  /*
   * Any posted document that charged tax but has NO per-authority rows.
   *
   * This is the check that names the culprit. The drift check below
   * proves something is wrong; this one says which document, which is
   * the difference between a number to chase and a line to fix. It was
   * added after the warranty-credit path was found building its own
   * credit memo and posting tax to the catch-all account without ever
   * writing a split.
   */
  const unsplitInv = (
    await p.invoice.findMany({
      where: { status: { not: "VOID" }, postedAt: { not: null } },
      select: { id: true, invoiceNo: true, taxTotal: true },
    })
  ).filter((i) => n(i.taxTotal) !== 0 && !byInvoice.has(i.id));
  const unsplitCm = (
    await p.creditMemo.findMany({
      where: { status: { not: "VOID" }, postedAt: { not: null } },
      select: { id: true, creditMemoNo: true, taxTotal: true },
    })
  ).filter((c) => n(c.taxTotal) !== 0 && !byCredit.has(c.id));
  const unsplit = [
    ...unsplitInv.map((i) => i.invoiceNo),
    ...unsplitCm.map((c) => c.creditMemoNo),
  ];
  console.log(
    "CHECK every posted document that charged tax was split by authority:",
    unsplit.length === 0
      ? "OK"
      : "NO SPLIT on " + unsplit.join(", ") + " — tax posted to no authority",
  );

  // The authority liabilities must add up to what the GL carries across
  // all the sales-tax accounts.
  const owed = new Map<string, number>();
  for (const l of docTaxLines) {
    owed.set(l.authority, round2((owed.get(l.authority) ?? 0) + n(l.amount)));
  }
  for (const [authority, amount] of [...owed.entries()].sort((a, b) => b[1] - a[1])) {
    console.log("  owed to " + authority.padEnd(24) + amount.toFixed(2).padStart(11));
  }

  const taxAccounts = await p.account.findMany({
    where: { subType: "SALES_TAX_PAYABLE" },
    select: { number: true, name: true, balance: true },
  });
  const glTax = taxAccounts.reduce((s, a) => s + n(a.balance), 0);
  const splitTotal = [...owed.values()].reduce((s, v) => s + v, 0);
  console.log("  documents say  ", splitTotal.toFixed(2).padStart(12));
  console.log("  the ledger says", glTax.toFixed(2).padStart(12));
  console.log(
    "CHECK the authority splits agree with the sales-tax accounts:",
    Math.abs(splitTotal - glTax) < 0.005
      ? "OK"
      : "DRIFT of " + (splitTotal - glTax).toFixed(2),
  );
}

/* ═══════════════════════════════ bank reconciliation ═══════════════ */
console.log("\n=== bank reconciliation ===");

/*
 * Each chequebook must have its OWN GL account.
 *
 * Two bank accounts sharing one account cannot be reconciled
 * independently: their movements commingle in the ledger, so proving one
 * statement would be done with the other's transactions. Checked here
 * rather than left to the schema because it is a seeding/setup mistake,
 * not something a constraint can express.
 */
{
  const activeBanks = await p.bankAccount.findMany({
    where: { isActive: true },
    select: { name: true, accountId: true, account: { select: { number: true } } },
  });
  const byGl = new Map<string, string[]>();
  for (const b of activeBanks) {
    const list = byGl.get(b.account.number) ?? [];
    list.push(b.name);
    byGl.set(b.account.number, list);
  }
  const shared = [...byGl.entries()].filter(([, names]) => names.length > 1);
  console.log(
    "CHECK each bank account has its own GL account:",
    shared.length === 0
      ? "OK (" + activeBanks.length + " account(s))"
      : shared.map(([gl, names]) => gl + " shared by " + names.join(" and ")).join("; "),
  );
}

const recs = await p.bankReconciliation.findMany({
  include: {
    bankAccount: { select: { name: true, accountId: true } },
    items: { include: { journalLine: { select: { debit: true, credit: true, accountId: true } } } },
  },
  orderBy: [{ bankAccountId: "asc" }, { statementDate: "asc" }],
});

if (recs.length === 0) {
  console.log("  (nothing reconciled yet)");
} else {
  /*
   * 1. A COMPLETED reconciliation must still balance.
   *
   * It balanced when it was filed — the action refuses otherwise. This
   * re-derives it from the rows afterwards, because the useful question
   * is whether it STILL balances: a later edit, a void, a deleted entry
   * could have moved a line underneath a reconciliation that was proved
   * months ago, and nothing else in the system would notice.
   */
  const unbalanced: string[] = [];
  for (const r of recs.filter((r) => r.status === "COMPLETED")) {
    const cleared = r.items.reduce(
      (acc, i) => round2(acc + n(i.journalLine.debit) - n(i.journalLine.credit)),
      0,
    );
    const closing = round2(n(r.openingBalance) + cleared);
    if (Math.abs(closing - n(r.statementBalance)) >= 0.005) {
      unbalanced.push(
        r.bankAccount.name +
          " @ " +
          r.statementDate.toISOString().slice(0, 10) +
          " (ticked " +
          closing.toFixed(2) +
          " vs statement " +
          n(r.statementBalance).toFixed(2) +
          ")",
      );
    }
  }
  console.log(
    "CHECK every completed reconciliation still balances:",
    unbalanced.length === 0
      ? "OK (" + recs.filter((r) => r.status === "COMPLETED").length + " proved)"
      : "OUT OF BALANCE: " + unbalanced.join(", "),
  );

  /*
   * 2. The opening-balance chain.
   *
   * Each reconciliation must open exactly where the previous one on that
   * account closed. The action enforces it on the way in; if this ever
   * disagrees, a reconciliation was reopened and refiled at a different
   * figure, and every month above it is resting on a number that no
   * longer holds.
   */
  const chainBreaks: string[] = [];
  const byAccount = new Map<string, typeof recs>();
  for (const r of recs) {
    const list = byAccount.get(r.bankAccountId) ?? [];
    list.push(r);
    byAccount.set(r.bankAccountId, list);
  }
  for (const [, list] of byAccount) {
    const done = list.filter((r) => r.status === "COMPLETED");
    for (let i = 1; i < done.length; i++) {
      const prev = done[i - 1], cur = done[i];
      if (Math.abs(n(cur.openingBalance) - n(prev.statementBalance)) >= 0.005) {
        chainBreaks.push(
          cur.bankAccount.name +
            " @ " +
            cur.statementDate.toISOString().slice(0, 10) +
            " opens at " +
            n(cur.openingBalance).toFixed(2) +
            " but the previous closed at " +
            n(prev.statementBalance).toFixed(2),
        );
      }
    }
  }
  console.log(
    "CHECK each reconciliation opens where the last one closed:",
    chainBreaks.length === 0 ? "OK" : "CHAIN BROKEN: " + chainBreaks.join("; "),
  );

  /*
   * 3. Every ticked line is a movement of the account it was ticked on.
   *
   * Ticking a line from a DIFFERENT account would let one account's
   * statement be proved with another's transactions, which is the single
   * most damaging thing that could go wrong here.
   */
  const foreign: string[] = [];
  for (const r of recs) {
    for (const i of r.items) {
      if (i.journalLine.accountId !== r.bankAccount.accountId) {
        foreign.push(r.bankAccount.name + " @ " + r.statementDate.toISOString().slice(0, 10));
        break;
      }
    }
  }
  console.log(
    "CHECK every ticked line belongs to the account it was ticked on:",
    foreign.length === 0 ? "OK" : "FOREIGN LINES on " + foreign.join(", "),
  );

  /*
   * 4. No line cleared twice.
   *
   * The database holds a unique constraint on journalLineId, so this
   * should be unbreakable. Checked anyway: an invariant worth a
   * constraint is worth confirming the constraint is still there.
   */
  const dupe = await p.$queryRaw<{ c: bigint }[]>`
    SELECT COUNT(*)::bigint AS c FROM (
      SELECT "journalLineId" FROM reconciliation_items
      GROUP BY "journalLineId" HAVING COUNT(*) > 1
    ) d`;
  const dupeCount = Number(dupe[0]?.c ?? 0);
  console.log(
    "CHECK no ledger line is cleared on two reconciliations:",
    dupeCount === 0 ? "OK" : dupeCount + " line(s) cleared twice",
  );

  /*
   * 5. Nothing may be voided AFTER it cleared the bank.
   *
   * The direction is what matters. Voiding reverses a posting; once the
   * bank has paid a cheque, reversing it means the ledger and the bank
   * can never agree again. Both void paths refuse it, and this proves no
   * such pair exists however it was created — comparing the void time
   * against the time the line was ticked, because a void cheque whose
   * (netting) pair was ticked afterwards is a different, harmless thing.
   */
  const itemRows = await p.reconciliationItem.findMany({
    select: {
      createdAt: true,
      journalLine: { select: { entryId: true } },
    },
  });
  const tickedAt = new Map<string, Date>();
  for (const i of itemRows) {
    const prev = tickedAt.get(i.journalLine.entryId);
    if (!prev || i.createdAt < prev) tickedAt.set(i.journalLine.entryId, i.createdAt);
  }
  const tickedEntryIds = [...tickedAt.keys()];

  const voidedCheques = await p.cheque.findMany({
    where: { status: "VOID", journalEntryId: { in: tickedEntryIds } },
    select: { chequeNumber: true, voidedAt: true, journalEntryId: true },
  });
  const voidedDeposits = await p.deposit.findMany({
    where: { status: "VOID", journalEntries: { some: { id: { in: tickedEntryIds } } } },
    select: { depositNo: true, voidedAt: true, journalEntries: { select: { id: true } } },
  });

  const afterClearing: string[] = [];
  const tickedWhileVoid: string[] = [];
  for (const c of voidedCheques) {
    const t = c.journalEntryId ? tickedAt.get(c.journalEntryId) : undefined;
    if (!t || !c.voidedAt) continue;
    if (c.voidedAt > t) afterClearing.push("cheque " + c.chequeNumber);
    else tickedWhileVoid.push("cheque " + c.chequeNumber);
  }
  for (const d of voidedDeposits) {
    const times = d.journalEntries
      .map((e) => tickedAt.get(e.id))
      .filter((x): x is Date => Boolean(x));
    if (times.length === 0 || !d.voidedAt) continue;
    const earliest = times.reduce((a, b) => (a < b ? a : b));
    if (d.voidedAt > earliest) afterClearing.push(d.depositNo);
    else tickedWhileVoid.push(d.depositNo);
  }

  console.log(
    "CHECK nothing was voided after it cleared the bank:",
    afterClearing.length === 0 ? "OK" : "VOIDED AFTER CLEARING: " + afterClearing.join(", "),
  );
  // Not a failure: a void pair nets to zero, so ticking it moves no
  // figure. Reported because a void cheque recorded as having cleared is
  // misleading in the record even when the arithmetic survives, and the
  // bulk tick deliberately skips reversed entries to avoid it.
  console.log(
    "NOTE  already-void documents whose netting pair was ticked:",
    tickedWhileVoid.length === 0 ? "none" : tickedWhileVoid.join(", "),
  );

  /*
   * 6. Only one reconciliation open per account.
   *
   * Two at once would each be working from the same uncleared lines and
   * racing for them.
   */
  const openCounts = new Map<string, number>();
  for (const r of recs.filter((r) => r.status === "IN_PROGRESS")) {
    openCounts.set(r.bankAccount.name, (openCounts.get(r.bankAccount.name) ?? 0) + 1);
  }
  const multi = [...openCounts.entries()].filter(([, c]) => c > 1);
  console.log(
    "CHECK at most one reconciliation is open per account:",
    multi.length === 0 ? "OK" : multi.map(([k, c]) => k + " has " + c).join(", "),
  );

  for (const r of recs) {
    console.log(
      "  " +
        r.bankAccount.name.padEnd(22) +
        r.statementDate.toISOString().slice(0, 10) +
        "  " +
        n(r.statementBalance).toFixed(2).padStart(12) +
        "  " +
        String(r.items.length).padStart(3) +
        " line(s)  " +
        r.status,
    );
  }
}

/* ═══════════════════════════════════ period close ═════════════════ */
console.log("\n=== period close ===");

const closes = await p.periodClose.findMany({
  // Tie-broken by id so the chain check reads rows in a stable order even
  // if two were written in the same millisecond.
  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  include: { closedBy: { select: { fullName: true } } },
});

if (closes.length === 0) {
  console.log("  (the books have never been closed)");
} else {
  const effective = closes[closes.length - 1];
  console.log(
    "  " +
      (effective.closedThrough
        ? "closed through " + effective.closedThrough.toISOString().slice(0, 10)
        : "every period open (last change reopened everything)") +
      " — last moved by " +
      effective.closedBy.fullName,
  );

  /*
   * 1. Nothing was posted INTO a closed period after it closed.
   *
   * This is the invariant the whole control exists for, and it is not
   * "no entry is dated inside a closed period" — of course entries are,
   * that is what was closed. It is that no entry was CREATED after a
   * close while being DATED on or before that close's date. Compared
   * against each close row's own timestamp, so reopening and re-closing
   * reads correctly rather than flagging everything.
   */
  const breaches: string[] = [];
  for (const c of closes) {
    if (c.isReopen || !c.closedThrough) continue;
    const posted = await p.journalEntry.findMany({
      where: {
        createdAt: { gt: c.createdAt },
        entryDate: { lte: c.closedThrough },
      },
      select: { entryNo: true, entryDate: true, createdAt: true, source: true },
    });
    for (const e of posted) {
      // A later reopen legitimately allows it. Only count entries written
      // while this close was still the one in force.
      const reopenedAfter = closes.find(
        (r) => r.isReopen && r.createdAt > c.createdAt && r.createdAt < e.createdAt,
      );
      if (reopenedAfter) continue;
      breaches.push(
        e.entryNo +
          " dated " +
          e.entryDate.toISOString().slice(0, 10) +
          " written " +
          e.createdAt.toISOString().slice(0, 10) +
          " (" +
          e.source +
          ")",
      );
    }
  }
  console.log(
    "CHECK nothing was posted into a period after it closed:",
    breaches.length === 0 ? "OK" : "BREACH: " + [...new Set(breaches)].join(", "),
  );

  /*
   * 2. The history is a chain.
   *
   * Each row must record the closing date it replaced. If it does not,
   * the log stops being a history and becomes a set of disconnected
   * assertions — and "who reopened March" becomes unanswerable, which is
   * the only reason the table exists rather than a mutable date.
   */
  const chain: string[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1], cur = closes[i];
    const stated = cur.previousThrough?.getTime() ?? null;
    if (stated !== (prev.closedThrough?.getTime() ?? null)) {
      chain.push(
        (cur.closedThrough?.toISOString().slice(0, 10) ?? "none") +
          " claims it replaced " +
          (cur.previousThrough?.toISOString().slice(0, 10) ?? "nothing") +
          " but the row before closed through " +
          (prev.closedThrough?.toISOString().slice(0, 10) ?? "none"),
      );
    }
  }
  if (closes[0].previousThrough !== null) {
    chain.push("the first close claims to have replaced an earlier date");
  }
  console.log(
    "CHECK the close history is an unbroken chain:",
    chain.length === 0 ? "OK (" + closes.length + " row(s))" : chain.join("; "),
  );

  /*
   * 3. Every backwards move is flagged as a reopen.
   *
   * The flag is what the compliance register filters on. A reopen
   * recorded as an ordinary close would be a backwards move nobody is
   * told about, which is precisely the move worth telling someone about.
   */
  const misflagged: string[] = [];
  for (const c of closes) {
    if (!c.previousThrough) continue;
    // A null closing date is fully open, which is as far back as it goes.
    const wentBack = c.closedThrough === null || c.closedThrough < c.previousThrough;
    if (wentBack !== c.isReopen) {
      misflagged.push(
        (c.closedThrough?.toISOString().slice(0, 10) ?? "none") +
          (wentBack ? " moved back but is not flagged as a reopen" : " is flagged as a reopen but moved forward"),
      );
    }
  }
  console.log(
    "CHECK every backwards move is flagged as a reopen:",
    misflagged.length === 0 ? "OK" : misflagged.join("; "),
  );

  /* 4. A reopen must carry a reason; the action demands one. */
  const reasonless = closes.filter((c) => c.isReopen && !c.reason?.trim());
  console.log(
    "CHECK every reopen records a reason:",
    reasonless.length === 0
      ? "OK (" + closes.filter((c) => c.isReopen).length + " reopen(s))"
      : reasonless.length + " reopen(s) with no reason",
  );

  for (const c of closes) {
    console.log(
      "  " +
        c.createdAt.toISOString().slice(0, 16).replace("T", " ") +
        "  " +
        (c.isReopen ? "REOPEN " : "CLOSE  ") +
        (c.closedThrough?.toISOString().slice(0, 10) ?? "none      ") +
        "  was " +
        (c.previousThrough?.toISOString().slice(0, 10) ?? "none").padEnd(12) +
        (c.reason ?? ""),
    );
  }
}

/* ═══════════════════════════════ general journal ══════════════════ */
console.log("\n=== general journal (manual entries) ===");

{
  const manual = await p.journalEntry.findMany({
    where: { source: "MANUAL" },
    orderBy: [{ entryDate: "asc" }, { entryNo: "asc" }],
    select: {
      id: true,
      entryNo: true,
      entryDate: true,
      memo: true,
      isReversal: true,
      reversesId: true,
      createdById: true,
      lines: {
        select: {
          debit: true,
          credit: true,
          account: { select: { number: true, name: true, subType: true } },
        },
      },
    },
  });

  console.log("  " + manual.length + " manual entr(ies)");

  /*
   * 1. Every manual entry balances.
   *
   * postJournalEntry refuses an unbalanced entry, so this is checking the
   * chokepoint rather than the screen — which is the point of running it
   * from outside the application.
   */
  const unbalanced: string[] = [];
  for (const e of manual) {
    const d = e.lines.reduce((a, l) => a + Math.round(Number(l.debit) * 100), 0);
    const c = e.lines.reduce((a, l) => a + Math.round(Number(l.credit) * 100), 0);
    if (d !== c) {
      unbalanced.push(e.entryNo + " (" + (d / 100).toFixed(2) + " vs " + (c / 100).toFixed(2) + ")");
    }
  }
  console.log(
    "CHECK every manual journal entry balances:",
    unbalanced.length === 0 ? "OK" : "FAIL " + unbalanced.join("; "),
  );

  /*
   * 2. No manual entry touches a derived control account.
   *
   * The one this module exists to enforce. A/R, A/P, Inventory, the
   * sales-tax accounts, Undeposited Funds and Accrued Payroll are all
   * proved against subledgers elsewhere in this very script; a manual line
   * on any of them makes those checks wrong while the trial balance goes
   * on balancing. Recomputed here from the account's own subType rather
   * than from the application's list, so the two cannot drift together.
   */
  const CONTROL_SUBTYPES = new Set([
    "ACCOUNTS_RECEIVABLE",
    "ACCOUNTS_PAYABLE",
    "INVENTORY",
    "SALES_TAX_PAYABLE",
  ]);
  const CONTROL_NUMBERS = new Set(["1100", "2300"]);
  const trespass: string[] = [];
  for (const e of manual) {
    for (const l of e.lines) {
      if (
        CONTROL_SUBTYPES.has(l.account.subType) ||
        CONTROL_NUMBERS.has(l.account.number)
      ) {
        trespass.push(
          e.entryNo + " posts to " + l.account.number + " " + l.account.name,
        );
      }
    }
  }
  console.log(
    "CHECK no manual entry posts to a derived control account:",
    trespass.length === 0 ? "OK" : "FAIL " + trespass.join("; "),
  );

  /*
   * 3. No manual entry has a line carrying both a debit and a credit, and
   *    none is negative. Both are refused at the chokepoint.
   */
  const malformed: string[] = [];
  for (const e of manual) {
    for (const l of e.lines) {
      const d = Number(l.debit), c = Number(l.credit);
      if (d > 0 && c > 0) malformed.push(e.entryNo + " has a line with both columns");
      if (d < 0 || c < 0) malformed.push(e.entryNo + " has a negative line");
    }
  }
  console.log(
    "CHECK no manual line is negative or double-sided:",
    malformed.length === 0 ? "OK" : "FAIL " + malformed.join("; "),
  );

  /*
   * 4. Every manual entry has a memo. It is the only explanation the
   *    ledger will ever carry for a posting with no document.
   */
  const silent = manual.filter((e) => !e.memo || e.memo.trim().length < 5);
  console.log(
    "CHECK every manual entry carries a memo:",
    silent.length === 0 ? "OK" : "FAIL " + silent.map((e) => e.entryNo).join(", "),
  );

  /*
   * 5. A reversal mirrors its original exactly.
   *
   * Line for line, debit against credit. If this drifts, the pair no
   * longer nets to zero and the reversal has quietly become an adjustment.
   */
  const byId = new Map(manual.map((e) => [e.id, e]));
  const mismatched: string[] = [];
  for (const r of manual.filter((e) => e.isReversal && e.reversesId)) {
    const o = byId.get(r.reversesId!);
    if (!o) continue;
    const key = (ls: typeof r.lines) =>
      ls
        .map(
          (l) =>
            l.account.number +
            ":" +
            Math.round(Number(l.debit) * 100) +
            ":" +
            Math.round(Number(l.credit) * 100),
        )
        .sort()
        .join("|");
    const flipped = (ls: typeof r.lines) =>
      ls
        .map(
          (l) =>
            l.account.number +
            ":" +
            Math.round(Number(l.credit) * 100) +
            ":" +
            Math.round(Number(l.debit) * 100),
        )
        .sort()
        .join("|");
    if (key(r.lines) !== flipped(o.lines)) {
      mismatched.push(r.entryNo + " does not mirror " + o.entryNo);
    }
  }
  console.log(
    "CHECK every reversal mirrors its original line for line:",
    mismatched.length === 0
      ? "OK (" + manual.filter((e) => e.isReversal).length + " reversal(s))"
      : "FAIL " + mismatched.join("; "),
  );

  /* 6. Nothing is reversed twice — that would re-post the original. */
  const counts = new Map<string, number>();
  for (const r of manual) {
    if (r.reversesId) counts.set(r.reversesId, (counts.get(r.reversesId) ?? 0) + 1);
  }
  const twice = [...counts.entries()].filter(([, n]) => n > 1);
  console.log(
    "CHECK no entry was reversed more than once:",
    twice.length === 0
      ? "OK"
      : "FAIL " + twice.map(([id]) => byId.get(id)?.entryNo ?? id).join(", "),
  );

  /*
   * 7. Every manual entry is in the compliance register.
   *
   * A posting with no document is exactly what a reviewer needs to find,
   * so postManualEntry writes its audit row with isSensitive set. If an
   * entry exists with no sensitive audit row against it, something posted
   * to the ledger around the action — which is the interesting case.
   */
  const logged = await p.auditLog.findMany({
    where: { entity: "JournalEntry", isSensitive: true },
    select: { entityId: true },
  });
  const loggedIds = new Set(logged.map((l) => l.entityId));
  const unlogged = manual.filter((e) => !loggedIds.has(e.id));
  console.log(
    "CHECK every manual entry is in the compliance register:",
    unlogged.length === 0
      ? "OK (" + manual.length + " entr(ies))"
      : "FAIL " + unlogged.map((e) => e.entryNo).join(", "),
  );

  for (const e of manual) {
    const amt = e.lines.reduce((a, l) => a + Number(l.debit), 0);
    console.log(
      "  " +
        e.entryNo.padEnd(14) +
        e.entryDate.toISOString().slice(0, 10) +
        "  " +
        amt.toFixed(2).padStart(10) +
        "  " +
        (e.isReversal ? "[reversal] " : "") +
        (e.memo ?? ""),
    );
  }
}

/* ═══════════════════════════════ chart of accounts ════════════════ */
console.log("\n=== chart of accounts ===");

{
  const accounts = await p.account.findMany({
    orderBy: { number: "asc" },
    select: {
      id: true,
      number: true,
      name: true,
      type: true,
      subType: true,
      isActive: true,
      isSystem: true,
      balance: true,
    },
  });
  console.log("  " + accounts.length + " account(s)");

  /*
   * 1. THE CACHED BALANCE AGREES WITH THE JOURNAL LINES.
   *
   * `Account.balance` is a denormalisation that postJournalEntry maintains
   * alongside every write. Nothing re-derives it in the application, and
   * the chart of accounts, the trial balance AND the rule about whether an
   * account may be deactivated all read it. If it drifts, an account
   * holding a real balance reads as zero and can be deactivated — after
   * which nothing can post to it, so the balance can never be cleared.
   *
   * Recomputed here from the lines, on the account's own normal side.
   */
  const lines = await p.journalLine.groupBy({
    by: ["accountId"],
    _sum: { debit: true, credit: true },
  });
  const summed = new Map(
    lines.map((l) => [
      l.accountId,
      {
        debit: Number(l._sum.debit ?? 0),
        credit: Number(l._sum.credit ?? 0),
      },
    ]),
  );
  const DEBIT_NORMAL = ["ASSET", "COST_OF_GOODS_SOLD", "EXPENSE", "OTHER_EXPENSE"];
  const drifted: string[] = [];
  for (const a of accounts) {
    const sum = summed.get(a.id) ?? { debit: 0, credit: 0 };
    const expected = DEBIT_NORMAL.includes(a.type)
      ? sum.debit - sum.credit
      : sum.credit - sum.debit;
    const cached = Number(a.balance);
    if (Math.round(expected * 100) !== Math.round(cached * 100)) {
      drifted.push(
        a.number +
          " " +
          a.name +
          ": cached " +
          cached.toFixed(2) +
          " vs lines " +
          expected.toFixed(2),
      );
    }
  }
  console.log(
    "CHECK every cached account balance agrees with its journal lines:",
    drifted.length === 0 ? "OK (" + accounts.length + " account(s))" : "FAIL " + drifted.join("; "),
  );

  /*
   * 2. Every account the posting engine names by number exists.
   *
   * SYSTEM_ACCOUNTS maps a role to a literal string. A missing one does
   * not fail until something tries to post that role, which may be a
   * month later.
   */
  const byNumber = new Map(accounts.map((a) => [a.number, a]));
  const absent = Object.entries(SYSTEM_ACCOUNTS).filter(([, n]) => !byNumber.has(n));
  console.log(
    "CHECK every account the posting engine addresses exists:",
    absent.length === 0
      ? "OK (" + Object.keys(SYSTEM_ACCOUNTS).length + " role(s))"
      : "FAIL missing " + absent.map(([r, n]) => n + " (" + r + ")").join(", "),
  );

  /*
   * 3. ...and is flagged isSystem.
   *
   * The flag is what the chart-of-accounts screen used to rely on, and it
   * was hand-maintained and wrong for five accounts: 2300, 4300, 4950,
   * 6000 and 6900 were all addressed by number and none was flagged. The
   * seed now derives it, and this is the check that keeps it derived.
   */
  const unflagged = Object.entries(SYSTEM_ACCOUNTS).filter(
    ([, n]) => byNumber.has(n) && !byNumber.get(n)!.isSystem,
  );
  console.log(
    "CHECK every engine account is flagged isSystem:",
    unflagged.length === 0 ? "OK" : "FAIL " + unflagged.map(([r, n]) => n + " (" + r + ")").join(", "),
  );

  /*
   * 4. Each account's number sits in the block its type belongs to.
   *
   * The e2e suites' balance reader derives an account's normal side from
   * the leading digit, so a mismatch makes every delta assertion about
   * that account silently backwards.
   */
  const BLOCK: Record<string, string> = {
    ASSET: "1",
    LIABILITY: "2",
    EQUITY: "3",
    INCOME: "4",
    OTHER_INCOME: "4",
    COST_OF_GOODS_SOLD: "5",
    EXPENSE: "6",
    OTHER_EXPENSE: "6",
  };
  const misblocked = accounts.filter((a) => a.number[0] !== BLOCK[a.type]);
  console.log(
    "CHECK every account number sits in its type's block:",
    misblocked.length === 0
      ? "OK"
      : "FAIL " + misblocked.map((a) => a.number + " is " + a.type).join(", "),
  );

  /*
   * 5. At most one account per singleton control role.
   *
   * A second account with subType ACCOUNTS_RECEIVABLE would be refused by
   * the general journal — correctly, by the letter of the rule — while
   * nothing derived its balance, so the refusal would be explaining a
   * subledger that does not exist.
   */
  const SINGLETON = ["ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "INVENTORY"];
  const doubled: string[] = [];
  for (const sub of SINGLETON) {
    const held = accounts.filter((a) => a.subType === sub);
    if (held.length > 1) {
      doubled.push(sub + " held by " + held.map((a) => a.number).join(" and "));
    }
  }
  console.log(
    "CHECK each singleton control role is held by one account:",
    doubled.length === 0 ? "OK" : "FAIL " + doubled.join("; "),
  );

  /*
   * 6. No inactive account carries a balance.
   *
   * An inactive account stays on the trial balance — a balance cannot be
   * hidden — but nothing can post to it, so its balance can never be
   * cleared. That is a permanently stuck figure.
   */
  const stranded = accounts.filter(
    (a) => !a.isActive && Math.round(Number(a.balance) * 100) !== 0,
  );
  console.log(
    "CHECK no inactive account carries a balance:",
    stranded.length === 0
      ? "OK"
      : "FAIL " +
        stranded.map((a) => a.number + " holds " + Number(a.balance).toFixed(2)).join(", "),
  );

  /*
   * 7. Nothing still posting points at an inactive account.
   *
   * A product whose income account was deactivated fails at posting time,
   * on the next invoice for that part, with an error nobody will connect
   * to the chart of accounts.
   */
  const inactiveIds = new Set(accounts.filter((a) => !a.isActive).map((a) => a.id));
  const pointers: string[] = [];
  if (inactiveIds.size > 0) {
    const ids = [...inactiveIds];
    const [inc, cogs, invAcc, banks, comps] = await Promise.all([
      p.product.count({ where: { incomeAccountId: { in: ids } } }),
      p.product.count({ where: { cogsAccountId: { in: ids } } }),
      p.product.count({ where: { inventoryAccountId: { in: ids } } }),
      p.bankAccount.count({ where: { accountId: { in: ids } } }),
      p.taxComponent.count({ where: { accountId: { in: ids } } }),
    ]);
    if (inc) pointers.push(inc + " item income account(s)");
    if (cogs) pointers.push(cogs + " item COGS account(s)");
    if (invAcc) pointers.push(invAcc + " item inventory account(s)");
    if (banks) pointers.push(banks + " chequebook GL account(s)");
    if (comps) pointers.push(comps + " tax component account(s)");
  }
  console.log(
    "CHECK nothing live points at an inactive account:",
    pointers.length === 0
      ? "OK (" + inactiveIds.size + " inactive)"
      : "FAIL " + pointers.join(", "),
  );

  /*
   * 8. Every account carries a subType coherent with its type.
   *
   * The general journal reads the subType to decide what may be posted by
   * hand, so a liability carrying subType INVENTORY would be refused for
   * the wrong reason — and an asset carrying subType OTHER when it is
   * really the A/R account would not be refused at all.
   */
  const COHERENT: Record<string, string[]> = {
    ASSET: ["BANK", "ACCOUNTS_RECEIVABLE", "INVENTORY", "OTHER_CURRENT_ASSET", "FIXED_ASSET", "OTHER"],
    LIABILITY: ["ACCOUNTS_PAYABLE", "CREDIT_CARD", "SALES_TAX_PAYABLE", "OTHER_CURRENT_LIABILITY", "LONG_TERM_LIABILITY", "OTHER"],
    EQUITY: ["EQUITY", "RETAINED_EARNINGS", "OTHER"],
    INCOME: ["SALES_INCOME", "SERVICE_INCOME", "OTHER"],
    OTHER_INCOME: ["OTHER"],
    COST_OF_GOODS_SOLD: ["COGS", "OTHER"],
    EXPENSE: ["OPERATING_EXPENSE", "OTHER"],
    OTHER_EXPENSE: ["OTHER"],
  };
  const incoherent = accounts.filter(
    (a) => !(COHERENT[a.type] ?? []).includes(a.subType),
  );
  console.log(
    "CHECK every subType agrees with its account type:",
    incoherent.length === 0
      ? "OK"
      : "FAIL " + incoherent.map((a) => a.number + " is " + a.type + "/" + a.subType).join(", "),
  );
}

/* ═══════════════════════════ financial statements ═════════════════ */
console.log("\n=== financial statements ===");

{
  const settings = await p.companySettings.findUnique({
    where: { id: "default" },
    select: { fiscalYearStartMonth: true },
  });
  const fyMonth = settings?.fiscalYearStartMonth ?? 1;
  const asOf = new Date();
  const fyStart = fiscalYearStart(asOf, fyMonth);

  const accounts = await p.account.findMany({
    orderBy: { number: "asc" },
    select: { id: true, number: true, name: true, type: true },
  });
  const shape = (rows: { accountId: string; debit: unknown; credit: unknown }[]) =>
    sumsByAccount(
      rows.map((l) => ({
        accountId: l.accountId,
        debit: Number(l.debit),
        credit: Number(l.credit),
      })),
    );

  /*
   * BOTH WINDOWS MUST SHARE THE SAME CEILING.
   *
   * This query originally had no upper bound while the fiscal-year one did,
   * and the first run of these checks caught it: a bank charge dated
   * 2030-06-30 (suite 11 uses a far-future statement date) was inside the
   * cumulative figure and outside the current year, so the difference
   * surfaced as 32.50 of "prior year earnings" on books that have no prior
   * year at all. The number was not large and it was not obviously wrong,
   * which is exactly the problem.
   *
   * Note the filter is on the ENTRY's date, not the line's — cutting a set
   * of balanced entries by entry leaves a balanced set, because both legs
   * go or neither does. Cutting by line would not, and would break the
   * identity for any entry straddling the boundary.
   */
  const [allRows, yearRows] = await Promise.all([
    p.journalLine.findMany({
      where: { entry: { entryDate: { lte: asOf } } },
      select: { accountId: true, debit: true, credit: true },
    }),
    p.journalLine.findMany({
      where: { entry: { entryDate: { gte: fyStart, lte: asOf } } },
      select: { accountId: true, debit: true, credit: true },
    }),
  ]);
  const allSums = shape(allRows);
  const yearSums = shape(yearRows);

  console.log(
    "  fiscal year starts month " +
      fyMonth +
      ", so the current year began " +
      fyStart.toISOString().slice(0, 10),
  );

  const bs = buildBalanceSheet({ accounts, asOfSums: allSums, currentYearSums: yearSums });
  console.log(
    "  assets " +
      bs.assets.total.toFixed(2) +
      " | liabilities " +
      bs.liabilities.total.toFixed(2) +
      " | equity " +
      bs.totalEquity.toFixed(2),
  );

  /*
   * 1. THE IDENTITY. assets = liabilities + equity.
   *
   * This is the one the whole ledger exists to satisfy, and it does NOT
   * follow from the trial balance balancing. Income and expense accounts
   * are nominal and nothing in this system closes them into retained
   * earnings, so the statement balances only once their cumulative result
   * is carried in equity. Recomputed here from the journal lines, by the
   * same module the screen uses — deliberately the same module, so that a
   * bug in it shows up as a FAIL rather than as two wrong answers that
   * agree.
   */
  console.log(
    "CHECK assets equal liabilities plus equity:",
    bs.balances ? "OK (difference 0.00)" : "FAIL out by " + bs.difference.toFixed(2),
  );

  /*
   * 2. The fiscal-year split is exact.
   *
   * Prior years plus the current year must equal the cumulative result to
   * the cent. The current year is queried and the prior years derived by
   * subtraction precisely so that a boundary cannot drop or double a day's
   * postings; this is the check that the derivation holds.
   */
  const cumulative = netIncomeOf(accounts, allSums);
  const split = Math.round((bs.priorYearEarnings + bs.currentYearEarnings) * 100);
  console.log(
    "CHECK the fiscal-year earnings split sums to the cumulative result:",
    split === Math.round(cumulative * 100)
      ? "OK (" +
        bs.priorYearEarnings.toFixed(2) +
        " + " +
        bs.currentYearEarnings.toFixed(2) +
        " = " +
        cumulative.toFixed(2) +
        ")"
      : "FAIL split " + (split / 100).toFixed(2) + " vs cumulative " + cumulative.toFixed(2),
  );

  /*
   * 3. The two statements agree with each other.
   *
   * The profit and loss for the fiscal year to date must produce exactly
   * the figure the balance sheet carries on its "net income — fiscal year
   * to date" line. They are built by different functions over different
   * groupings, so this is a real cross-check and not a tautology: a sign
   * error in either one, or a class left out of the P&L's sections, shows
   * up here.
   */
  const pl = buildProfitAndLoss(accounts, yearSums);
  console.log(
    "CHECK the profit and loss agrees with the balance sheet:",
    Math.round(pl.netIncome * 100) === Math.round(bs.currentYearEarnings * 100)
      ? "OK (net income " + pl.netIncome.toFixed(2) + ")"
      : "FAIL P&L " +
        pl.netIncome.toFixed(2) +
        " vs balance sheet " +
        bs.currentYearEarnings.toFixed(2),
  );

  /*
   * 4. Each statement section's lines sum to the total printed against it.
   *
   * Cheap, and it catches the class of builder bug where a line is
   * filtered out of the display but left in the total, or vice versa —
   * which reads as a statement that does not add up in front of whoever
   * is relying on it.
   */
  const sections = [
    pl.income,
    pl.costOfSales,
    pl.expenses,
    pl.otherIncome,
    pl.otherExpenses,
    bs.assets,
    bs.liabilities,
    bs.equityAccounts,
  ];
  const badSections = sections.filter((sec) => {
    const summed = sec.lines.reduce((a, l) => a + Math.round(l.amount * 100), 0);
    return summed !== Math.round(sec.total * 100);
  });
  console.log(
    "CHECK every statement section's lines sum to its own total:",
    badSections.length === 0
      ? "OK (" + sections.length + " section(s))"
      : "FAIL " + badSections.map((sec) => sec.label).join(", "),
  );

  console.log(
    "  P&L year to date: income " +
      pl.income.total.toFixed(2) +
      ", cost of sales " +
      pl.costOfSales.total.toFixed(2) +
      ", gross profit " +
      pl.grossProfit.toFixed(2) +
      (pl.grossMarginPct === null ? "" : " (" + pl.grossMarginPct.toFixed(1) + "%)") +
      ", net income " +
      pl.netIncome.toFixed(2),
  );
}

/* ═══════════════════════════ customer statements ══════════════════ */
console.log("\n=== customer statements ===");

{
  const arAccount = await p.account.findUnique({
    where: { number: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE },
    select: { id: true, balance: true },
  });

  if (!arAccount) {
    console.log("CHECK A/R control account exists: FAIL 1200 is missing");
  } else {
    const arLines = await p.journalLine.findMany({
      where: { accountId: arAccount.id },
      select: {
        debit: true,
        credit: true,
        customerId: true,
        entry: { select: { entryNo: true, source: true } },
      },
    });

    /*
     * 1. EVERY A/R LINE CARRIES A CUSTOMER.
     *
     * This is the precondition for statements existing at all. A statement
     * is the A/R control account replayed per customer, so a posting to
     * 1200 with no customer against it is money the control account holds
     * and no statement will ever show. The customer balances would then
     * sum to less than 1200 — and the shop would chase a total it could
     * not break down.
     *
     * `JournalLine.customerId` is nullable because A/P lines use
     * vendorId instead, so nothing in the schema enforces this.
     */
    const orphaned = arLines.filter((l) => !l.customerId);
    console.log(
      "CHECK every A/R line is posted against a customer:",
      orphaned.length === 0
        ? "OK (" + arLines.length + " line(s))"
        : "FAIL " +
          orphaned.length +
          " line(s) with no customer: " +
          orphaned
            .slice(0, 5)
            .map((l) => l.entry.entryNo + " (" + l.entry.source + ")")
            .join(", "),
    );

    /*
     * 2. The per-customer balances sum to the control account.
     *
     * Holds by construction given check 1 — which is exactly why it is
     * worth asserting: if it ever fails while check 1 passes, the cached
     * 1200 balance has drifted from its own lines.
     */
    const byCustomer = new Map<string, number>();
    let lineTotal = 0;
    for (const l of arLines) {
      const d = Number(l.debit) - Number(l.credit);
      lineTotal += d;
      if (l.customerId) {
        byCustomer.set(l.customerId, (byCustomer.get(l.customerId) ?? 0) + d);
      }
    }
    const customerSum = [...byCustomer.values()].reduce((a, b) => a + b, 0);
    const cached = Number(arAccount.balance);
    console.log(
      "CHECK customer balances sum to 1200 Accounts Receivable:",
      Math.round(customerSum * 100) === Math.round(cached * 100)
        ? "OK (" + cached.toFixed(2) + " across " + byCustomer.size + " customer(s))"
        : "FAIL customers " +
          customerSum.toFixed(2) +
          " vs control " +
          cached.toFixed(2) +
          " (lines total " +
          lineTotal.toFixed(2) +
          ")",
    );

    /*
     * 3. Each customer's LEDGER balance equals their DOCUMENT balance.
     *
     * The existing A/R check does this in aggregate, where two customers'
     * errors can cancel out. Per customer they cannot. A document posted
     * against the wrong customer, or for an amount that disagrees with its
     * own total, shows up here and nowhere else — and it is the figure on
     * the statement that customer receives.
     */
    const [invoices, memos, payments, customers] = await Promise.all([
      p.invoice.findMany({
        where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } },
        select: { customerId: true, balanceDue: true },
      }),
      p.creditMemo.findMany({
        where: { status: { in: ["OPEN", "APPLIED"] } },
        select: { customerId: true, total: true, amountApplied: true },
      }),
      p.customerPayment.findMany({ select: { customerId: true, unapplied: true } }),
      p.customer.findMany({ select: { id: true, customerNo: true, companyName: true } }),
    ]);

    const docBalance = new Map<string, number>();
    const add = (id: string, v: number) =>
      docBalance.set(id, (docBalance.get(id) ?? 0) + v);
    for (const i of invoices) add(i.customerId, Number(i.balanceDue));
    for (const m of memos)
      add(m.customerId, -(Number(m.total) - Number(m.amountApplied)));
    for (const x of payments) add(x.customerId, -Number(x.unapplied));

    const nameOf = new Map(
      customers.map((c) => [c.id, c.customerNo + " " + c.companyName]),
    );
    const ids = new Set([...byCustomer.keys(), ...docBalance.keys()]);
    const mismatched: string[] = [];
    for (const id of ids) {
      const ledger = Math.round((byCustomer.get(id) ?? 0) * 100);
      const docs = Math.round((docBalance.get(id) ?? 0) * 100);
      if (ledger !== docs) {
        mismatched.push(
          (nameOf.get(id) ?? id) +
            ": ledger " +
            (ledger / 100).toFixed(2) +
            " vs documents " +
            (docs / 100).toFixed(2),
        );
      }
    }
    console.log(
      "CHECK each customer's ledger balance equals their documents:",
      mismatched.length === 0
        ? "OK (" + ids.size + " customer(s))"
        : "FAIL " + mismatched.slice(0, 6).join("; "),
    );

    const owing = [...byCustomer.entries()]
      .filter(([, v]) => Math.round(v * 100) !== 0)
      .sort((a, b) => b[1] - a[1]);
    for (const [id, v] of owing.slice(0, 10)) {
      console.log("  " + (nameOf.get(id) ?? id).padEnd(34) + v.toFixed(2).padStart(11));
    }
  }
}

/* ═══════════════════════════════ credit refunds ═══════════════════ */
console.log("\n=== credit refunds ===");

{
  const refundLines = await p.chequeLine.findMany({
    where: { source: "CREDIT_REFUND" },
    select: {
      id: true,
      amount: true,
      total: true,
      creditMemoId: true,
      cheque: {
        select: {
          id: true,
          chequeNumber: true,
          status: true,
          customerId: true,
          payeeType: true,
          journalEntryId: true,
        },
      },
      creditMemo: {
        select: {
          creditMemoNo: true,
          customerId: true,
          status: true,
          total: true,
          amountApplied: true,
          refundedAt: true,
        },
      },
    },
  });
  console.log("  " + refundLines.length + " refund line(s)");

  /*
   * 1. Every refund line names the credit it pays back.
   *
   * The link is what makes the refund traceable in both directions, and
   * `creditMemoId` is nullable because the other three line sources do not
   * use it — so nothing in the schema enforces this.
   */
  const unlinked = refundLines.filter((l) => !l.creditMemoId);
  console.log(
    "CHECK every credit-refund line names a credit memo:",
    unlinked.length === 0
      ? "OK"
      : "FAIL " + unlinked.map((l) => "cheque #" + l.cheque.chequeNumber).join(", "),
  );

  /*
   * 2. A refund cheque is drawn to the CUSTOMER, and carries them.
   *
   * The posting debits 1200 for this customer; without the id on the
   * cheque, `buildChequeJournalLines` refuses to post at all, but a row
   * written by any other route would not be caught there.
   */
  const misattributed = refundLines.filter(
    (l) =>
      l.cheque.payeeType !== "CUSTOMER" ||
      !l.cheque.customerId ||
      (l.creditMemo && l.cheque.customerId !== l.creditMemo.customerId),
  );
  console.log(
    "CHECK every refund cheque is drawn to the credit's own customer:",
    misattributed.length === 0
      ? "OK"
      : "FAIL " +
        misattributed.map((l) => "cheque #" + l.cheque.chequeNumber).join(", "),
  );

  /*
   * 3. REFUNDED means printed, and printed means REFUNDED.
   *
   * Printing is what posts a cheque here, so it is also what settles the
   * credit. A memo marked refunded whose cheque is still a draft claims
   * the customer has been paid while the cheque is in a drawer; a printed
   * refund whose memo is still OPEN leaves the credit available to be
   * applied to an invoice as well — paying the customer twice.
   */
  const outOfStep: string[] = [];
  for (const l of refundLines) {
    if (!l.creditMemo) continue;
    const printed = l.cheque.status === "PRINTED";
    const refunded = l.creditMemo.status === "REFUNDED" || Boolean(l.creditMemo.refundedAt);
    if (printed && !refunded) {
      outOfStep.push(
        l.creditMemo.creditMemoNo + " is " + l.creditMemo.status + " but its cheque is printed",
      );
    }
    if (!printed && refunded && l.cheque.status !== "VOID") {
      outOfStep.push(
        l.creditMemo.creditMemoNo +
          " is refunded but cheque #" +
          l.cheque.chequeNumber +
          " is " +
          l.cheque.status,
      );
    }
  }
  console.log(
    "CHECK a credit is refunded exactly when its cheque is printed:",
    outOfStep.length === 0 ? "OK" : "FAIL " + outOfStep.join("; "),
  );

  /*
   * 4. Nothing is refunded twice, and no refund exceeds its credit.
   *
   * Two printed refund cheques against one credit is paying the customer
   * twice for the same return. A refund larger than the credit is the same
   * thing in one cheque.
   */
  const printedByMemo = new Map<string, number>();
  const overpaid: string[] = [];
  for (const l of refundLines) {
    if (!l.creditMemoId || !l.creditMemo) continue;
    if (l.cheque.status !== "PRINTED") continue;
    printedByMemo.set(
      l.creditMemoId,
      (printedByMemo.get(l.creditMemoId) ?? 0) + Number(l.total),
    );
    if (Math.round(Number(l.total) * 100) > Math.round(Number(l.creditMemo.total) * 100)) {
      overpaid.push(
        l.creditMemo.creditMemoNo +
          ": refunded " +
          Number(l.total).toFixed(2) +
          " against a credit of " +
          Number(l.creditMemo.total).toFixed(2),
      );
    }
  }
  const twice = [...printedByMemo.entries()].filter(([id]) => {
    const lines = refundLines.filter(
      (l) => l.creditMemoId === id && l.cheque.status === "PRINTED",
    );
    return lines.length > 1;
  });
  console.log(
    "CHECK no credit was refunded more than once:",
    twice.length === 0 ? "OK" : "FAIL " + twice.length + " credit(s) with two printed refunds",
  );
  console.log(
    "CHECK no refund exceeds the credit it pays back:",
    overpaid.length === 0 ? "OK" : "FAIL " + overpaid.join("; "),
  );

  for (const l of refundLines) {
    console.log(
      "  cheque #" +
        String(l.cheque.chequeNumber).padEnd(6) +
        l.cheque.status.padEnd(9) +
        Number(l.total).toFixed(2).padStart(10) +
        "  " +
        (l.creditMemo?.creditMemoNo ?? "(unlinked)"),
    );
  }
}

/* ═══════════════════════════ fixed asset register ═════════════════ */
console.log("\n=== fixed asset register ===");

{
  const assets = await p.fixedAsset.findMany({
    orderBy: { assetNo: "asc" },
    include: {
      postings: { orderBy: { periodKey: "asc" }, select: { periodKey: true, amount: true, journalEntryId: true } },
      assetAccount: { select: { id: true, number: true, balance: true } },
      accumAccount: { select: { id: true, number: true, balance: true } },
    },
  });
  console.log("  " + assets.length + " asset(s) in the register");

  const n = (x: unknown) => Number(x);
  const c = (x: number) => Math.round(x * 100);

  /*
   * 1. The cached accumulated figure agrees with the postings.
   *
   * `FixedAsset.accumulated` is a denormalisation maintained alongside
   * every DepreciationPosting write, exactly like Account.balance. The
   * register's book values and the "what is due" figure both read it, so
   * drift means the monthly run charges the wrong amount — and keeps
   * charging it.
   */
  const drifted: string[] = [];
  for (const a of assets) {
    const summed = a.postings.reduce((s, x) => s + n(x.amount), 0);
    if (c(summed) !== c(n(a.accumulated))) {
      drifted.push(
        a.assetNo + ": cached " + n(a.accumulated).toFixed(2) + " vs postings " + summed.toFixed(2),
      );
    }
  }
  console.log(
    "CHECK every asset's accumulated figure agrees with its postings:",
    drifted.length === 0 ? "OK" : "FAIL " + drifted.join("; "),
  );

  /*
   * 2. Nothing is depreciated past what it cost.
   *
   * The schedule's final-month true-up exists to make this impossible;
   * this is the check that says it worked. Over-depreciating leaves a
   * credit balance on an asset account while the trial balance goes on
   * balancing perfectly.
   */
  const over: string[] = [];
  for (const a of assets) {
    const base = Math.max(0, n(a.cost) - n(a.salvageValue));
    if (c(n(a.accumulated)) > c(base)) {
      over.push(
        a.assetNo + ": accumulated " + n(a.accumulated).toFixed(2) + " against a base of " + base.toFixed(2),
      );
    }
  }
  console.log(
    "CHECK no asset is depreciated past its depreciable base:",
    over.length === 0 ? "OK" : "FAIL " + over.join("; "),
  );

  /* 3. No charge falls outside the asset's useful life. */
  const outside: string[] = [];
  for (const a of assets) {
    if (a.postings.length > a.lifeMonths) {
      outside.push(a.assetNo + " has " + a.postings.length + " charges for a " + a.lifeMonths + "-month life");
    }
    const firstKey =
      a.inServiceOn.getFullYear() + "-" + String(a.inServiceOn.getMonth() + 1).padStart(2, "0");
    for (const post of a.postings) {
      if (post.periodKey < firstKey) {
        outside.push(a.assetNo + " charged " + post.periodKey + ", before it was in service (" + firstKey + ")");
      }
    }
  }
  console.log(
    "CHECK every depreciation charge falls inside the asset's life:",
    outside.length === 0 ? "OK" : "FAIL " + outside.join("; "),
  );

  /* 4. Every charge is attached to a posting in the ledger. */
  const orphaned = assets.flatMap((a) =>
    a.postings.filter((x) => !x.journalEntryId).map((x) => a.assetNo + " " + x.periodKey),
  );
  console.log(
    "CHECK every depreciation charge is attached to a journal entry:",
    orphaned.length === 0 ? "OK" : "FAIL " + orphaned.join(", "),
  );

  /*
   * 5. THE SUBLEDGER CHECK. The register's charges equal what the ledger
   *    holds from depreciation runs.
   *
   * Both come from the same action, so they cannot disagree unless
   * something wrote one without the other — which is the case worth
   * catching, because the register would then be quietly describing a
   * different set of books.
   */
  const depLines = await p.journalLine.findMany({
    where: { entry: { source: "DEPRECIATION" } },
    select: { debit: true, credit: true, accountId: true },
  });
  const accumIds = new Set(assets.map((a) => a.accumAccount.id));
  const ledgerDep = depLines
    .filter((l) => accumIds.has(l.accountId))
    .reduce((s, l) => s + n(l.credit) - n(l.debit), 0);
  const registerDep = assets.reduce(
    (s, a) => s + a.postings.reduce((t, x) => t + n(x.amount), 0),
    0,
  );
  console.log(
    "CHECK the register's charges equal the ledger's depreciation postings:",
    c(ledgerDep) === c(registerDep)
      ? "OK (" + registerDep.toFixed(2) + ")"
      : "FAIL register " + registerDep.toFixed(2) + " vs ledger " + ledgerDep.toFixed(2),
  );

  /* 6. A disposed asset has a date and a posting behind it. */
  const badDisposals = assets
    .filter((a) => a.status === "DISPOSED" && (!a.disposedOn || !a.disposalEntryId))
    .map((a) => a.assetNo);
  console.log(
    "CHECK every disposed asset has a date and a posting:",
    badDisposals.length === 0
      ? "OK (" + assets.filter((a) => a.status === "DISPOSED").length + " disposed)"
      : "FAIL " + badDisposals.join(", "),
  );

  /*
   * A NOTE, not a check: the register against the asset accounts.
   *
   * These are deliberately allowed to differ. A shop buys equipment with a
   * cheque coded straight to 1500, which is a real posting, so the asset
   * accounts can legitimately hold cost the register has not been told
   * about. That is an omission to surface rather than a posting to forbid —
   * so it is reported with its figure and does not fail the run.
   */
  const live = assets.filter((a) => a.status !== "DISPOSED");
  const regCost = live.reduce((s, a) => s + n(a.cost), 0);
  const costAccountIds = new Set(live.map((a) => a.assetAccount.id));
  const glCost = [...costAccountIds].reduce((s, id) => {
    const a = live.find((x) => x.assetAccount.id === id)!;
    return s + n(a.assetAccount.balance);
  }, 0);
  console.log(
    "NOTE register cost vs the asset accounts: register " +
      regCost.toFixed(2) +
      " | ledger " +
      glCost.toFixed(2) +
      (c(regCost) === c(glCost)
        ? " — agree"
        : " — differ by " +
          (regCost - glCost).toFixed(2) +
          " (equipment bought by cheque but not entered in the register, or a hand posting)"),
  );

  for (const a of assets) {
    console.log(
      "  " +
        a.assetNo.padEnd(8) +
        a.status.padEnd(19) +
        ("cost " + n(a.cost).toFixed(2)).padStart(16) +
        ("accum " + n(a.accumulated).toFixed(2)).padStart(18) +
        "  " +
        a.postings.length +
        " charge(s)  " +
        a.description.slice(0, 34),
    );
  }
}

await p.$disconnect();
