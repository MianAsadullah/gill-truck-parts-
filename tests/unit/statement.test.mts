/**
 * Customer statements.
 *
 * The figure on a statement is the one a customer will argue with, so the
 * tests below are mostly about boundaries and wording: which side of the
 * "from" date a line falls on, what a credit balance is allowed to say,
 * and whether a running balance adds up when the lines arrive out of order.
 */
import {
  openingBalance,
  buildStatement,
  ageOpenItems,
  agedRows,
  overdueOf,
  statementMessage,
  type ArLine,
  type OpenItem,
} from "../../src/lib/statement";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
const inv = (date: Date, amount: number, label = "INV"): ArLine =>
  ({ date, debit: amount, credit: 0, label, kind: "INVOICE", memo: null });
const pay = (date: Date, amount: number, label = "PAY"): ArLine =>
  ({ date, debit: 0, credit: amount, label, kind: "PAYMENT", memo: null });

/* ── the opening balance boundary ─────────────────────────────────── */
/*
 * Strictly before `from`. A line dated ON the from-date belongs to the
 * period being reported. Get it wrong and the first day is counted twice —
 * and on a month-end statement the first day is exactly where the previous
 * month's last invoice sits.
 */
{
  const lines = [inv(d(2026, 10, 31), 100), inv(d(2026, 11, 1), 200)];
  eq(openingBalance(lines, d(2026, 11, 1)), 100,
    "a line dated on the from-date is NOT in the opening balance");
  eq(openingBalance(lines, d(2026, 11, 2)), 300, "the day after, both are");
  eq(openingBalance(lines, d(2026, 10, 31)), 0, "and on the 31st, neither");
  eq(openingBalance([], d(2026, 1, 1)), 0, "no lines, no opening balance");
}
{
  const lines = [inv(d(2026, 1, 5), 500), pay(d(2026, 2, 10), 200)];
  eq(openingBalance(lines, d(2026, 6, 1)), 300, "payments reduce the opening balance");
}

/* ── a worked statement ───────────────────────────────────────────── */
{
  const lines: ArLine[] = [
    inv(d(2026, 9, 20), 400, "INV-0001"),
    inv(d(2026, 11, 5), 250, "INV-0002"),
    pay(d(2026, 11, 12), 400, "PAY-0001"),
    inv(d(2026, 11, 20), 125.5, "INV-0003"),
    { date: d(2026, 11, 25), debit: 0, credit: 30, label: "CM-0001", kind: "CREDIT", memo: "Core returned" },
  ];
  const s = buildStatement({ lines, from: d(2026, 11, 1), to: d(2026, 11, 30) });

  eq(s.opening, 400, "September's invoice is brought forward");
  eq(s.rows.length, 4, "four lines fall in November");
  eq(s.totalCharges, 375.5, "charges in the month");
  eq(s.totalCredits, 430, "credits in the month");
  eq(s.closing, 345.5, "closing = opening + charges − credits");
  ok(!s.quiet, "and the month was not quiet");

  /* The running balance is the column customers check by hand. */
  eq(s.rows.map((r) => r.runningBalance), [650, 250, 375.5, 345.5],
    "the running balance steps correctly down the page");
  eq(s.rows[0].label, "INV-0002", "oldest first");
  eq(s.rows[3].label, "CM-0001", "newest last");
  eq(s.rows[3].credit, 30, "a credit memo lands in the credit column");
  eq(s.rows[3].memo, "Core returned", "and keeps its memo");
}

/* Lines arriving out of order must still produce a sane running balance. */
{
  const lines = [
    inv(d(2026, 11, 20), 100, "C"),
    inv(d(2026, 11, 5), 100, "A"),
    inv(d(2026, 11, 10), 100, "B"),
  ];
  const s = buildStatement({ lines, from: d(2026, 11, 1), to: d(2026, 11, 30) });
  eq(s.rows.map((r) => r.label), ["A", "B", "C"], "rows are sorted into date order");
  eq(s.rows.map((r) => r.runningBalance), [100, 200, 300], "so the running balance is monotonic");
  eq(s.closing, 300, "and the closing balance is right");
}

/* Window edges are inclusive at both ends. */
{
  const lines = [
    inv(d(2026, 11, 1), 10, "first"),
    inv(d(2026, 11, 30), 20, "last"),
    inv(d(2026, 12, 1), 40, "after"),
  ];
  const s = buildStatement({ lines, from: d(2026, 11, 1), to: d(2026, 11, 30) });
  eq(s.rows.map((r) => r.label), ["first", "last"],
    "both the from-date and the to-date are inside the window");
  eq(s.closing, 30, "and the next month's invoice is not");
}

/* A quiet period still carries the balance forward — that is most of the
 * point of sending one. */
{
  const s = buildStatement({
    lines: [inv(d(2026, 5, 1), 90)],
    from: d(2026, 11, 1),
    to: d(2026, 11, 30),
  });
  ok(s.quiet, "nothing happened in November");
  eq(s.opening, 90, "but 90 was owed at the start");
  eq(s.closing, 90, "and still is at the end");
  eq(s.rows.length, 0, "with no rows");
}

/* An overpaid account goes into credit, and the statement says so rather
 * than showing a negative as if it were a debt. */
{
  const s = buildStatement({
    lines: [inv(d(2026, 11, 2), 100), pay(d(2026, 11, 3), 250)],
    from: d(2026, 11, 1),
    to: d(2026, 11, 30),
  });
  eq(s.closing, -150, "overpaying leaves a credit balance, carried as a negative");
  eq(s.rows[1].runningBalance, -150, "and the running balance goes below nil");
}

/* Cents, as everywhere. */
{
  const s = buildStatement({
    lines: [inv(d(2026, 11, 1), 0.1), inv(d(2026, 11, 2), 0.2)],
    from: d(2026, 11, 1),
    to: d(2026, 11, 30),
  });
  eq(s.closing, 0.3, "0.1 + 0.2 is 0.30 on a statement too");
}

/* ── ageing ───────────────────────────────────────────────────────── */
const asOf = d(2026, 11, 30);
const item = (dueDate: Date | null, outstanding: number, label = "INV"): OpenItem =>
  ({ label, dueDate, outstanding });

{
  const a = ageOpenItems(
    [
      item(d(2026, 12, 15), 100),   // not yet due
      item(d(2026, 11, 30), 50),    // due today
      item(d(2026, 11, 20), 70),    // 10 days over
      item(d(2026, 10, 20), 80),    // 41 days over
      item(d(2026, 8, 1), 90),      // 121 days over
    ],
    asOf,
  );
  eq(a.Current, 150, "not yet due and due today are both Current");
  eq(a["1 - 30"], 70, "ten days past due");
  eq(a["31 - 60"], 80, "forty-one days past due");
  eq(a["> 90"], 90, "and well over ninety");
  eq(a.total, 390, "the buckets sum to the total");
  eq(overdueOf(a), 240, "overdue is everything except Current");
}
{
  const a = ageOpenItems([item(null, 25)], asOf);
  eq(a.Current, 25, "an invoice with no due date counts as current, not overdue");
  eq(overdueOf(a), 0, "so nothing is overdue");
}
{
  const a = ageOpenItems([item(d(2026, 1, 1), 0), item(d(2026, 1, 1), 100)], asOf);
  eq(a.total, 100, "a fully-paid item contributes nothing and is skipped");
}
eq(ageOpenItems([], asOf).total, 0, "no open items, nothing aged");
{
  const a = ageOpenItems([item(d(2026, 11, 20), 0.1), item(d(2026, 11, 21), 0.2)], asOf);
  eq(a["1 - 30"], 0.3, "cents again");
}
{
  const rows = agedRows(ageOpenItems([item(d(2026, 11, 20), 10)], asOf));
  eq(rows.map((r) => r.label), ["Current", "1 - 30", "31 - 60", "61 - 90", "> 90"],
    "the buckets render in report order");
  eq(rows.length, 5, "all five, including the empty ones");
}

/* ── the wording ──────────────────────────────────────────────────── */
/*
 * These go out in bulk. A statement that demands payment for nothing, or
 * says "please pay" to a customer in credit, costs a phone call each time.
 */
ok(statementMessage(0, 0).includes("clear"), "a nil balance says the account is clear");
ok(!statementMessage(0, 0).toLowerCase().includes("please settle"),
  "and asks for nothing");
ok(statementMessage(-150, 0).includes("in credit by 150.00"),
  "a credit balance is described as credit, with the amount positive");
ok(!statementMessage(-150, 0).toLowerCase().includes("please settle"),
  "and never asks a customer in credit to pay");
ok(statementMessage(345.5, 0).includes("within terms"),
  "a balance with nothing overdue says it is within terms");
/* The substring "past due" appears in "Nothing is past due", which means
 * the opposite — so assert the intent, not the characters. */
ok(statementMessage(345.5, 0).toLowerCase().includes("nothing is past due"),
  "and states positively that nothing is late");
ok(!statementMessage(345.5, 0).toLowerCase().includes("earliest convenience"),
  "so it does not chase a customer who is within terms");
{
  const m = statementMessage(345.5, 70);
  ok(m.includes("345.50") && m.includes("70.00"),
    "with something overdue, both figures are named");
  ok(m.toLowerCase().includes("past its due date"), "and it says what the 70.00 is");
}

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
