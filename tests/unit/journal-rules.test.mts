/**
 * What a hand-written journal entry may touch, and whether it balances.
 *
 * The interesting half of this file is the control-account refusal. A
 * manual debit to 1200 does not adjust A/R; it makes the control account
 * disagree with the invoices that are supposed to prove it, and the trial
 * balance keeps balancing throughout. The tests below pin down which
 * accounts are refused, that the refusal is driven by subType rather than
 * by a list of numbers, and that bank accounts are warned about and not
 * blocked.
 */
import {
  controlRuleFor,
  isControlAccount,
  bankCaution,
  describeRefusal,
  journalTotals,
  describeImbalance,
  validateJournalShape,
} from "../../src/lib/journal-rules";
import { looksTransposed, wrongSideAmount } from "../../src/lib/difference-hints";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

const acct = (number: string, name: string, subType: string) => ({ number, name, subType });

/* ── tier 1: the derived control accounts are refused ─────────────── */

const ar = acct("1200", "Accounts Receivable", "ACCOUNTS_RECEIVABLE");
const ap = acct("2000", "Accounts Payable", "ACCOUNTS_PAYABLE");
const inv = acct("1300", "Inventory Asset", "INVENTORY");
const undep = acct("1100", "Undeposited Funds", "OTHER_CURRENT_ASSET");
const payroll = acct("2300", "Accrued Payroll", "OTHER_CURRENT_LIABILITY");

ok(isControlAccount(ar), "A/R is refused");
ok(isControlAccount(ap), "A/P is refused");
ok(isControlAccount(inv), "Inventory is refused");
ok(isControlAccount(undep), "Undeposited Funds is refused");
ok(isControlAccount(payroll), "Accrued Payroll is refused");

/* Every tax component, including ones the seed does not ship. The point of
 * keying on subType is that a shop adding a fourth jurisdiction is covered
 * without anyone editing journal-rules.ts. */
for (const n of ["2200", "2210", "2220", "2230", "2240", "2290"]) {
  ok(
    isControlAccount(acct(n, "Sales Tax Payable - somewhere", "SALES_TAX_PAYABLE")),
    "tax component " + n + " is refused by subType, not by a number list",
  );
}

/* ── ordinary accounts are postable ───────────────────────────────── */
ok(!isControlAccount(acct("1400", "Prepaid Expenses", "OTHER_CURRENT_ASSET")),
  "Prepaid Expenses is postable — shares a subType with Undeposited Funds");
ok(!isControlAccount(acct("2700", "Equipment Note Payable", "LONG_TERM_LIABILITY")),
  "a note payable is postable");
ok(!isControlAccount(acct("2100", "Company Credit Card", "CREDIT_CARD")),
  "a credit card is postable");
ok(!isControlAccount(acct("6000", "Wages Expense", "OPERATING_EXPENSE")),
  "an expense is postable");
ok(!isControlAccount(acct("4000", "Parts Income", "SALES_INCOME")),
  "income is postable");
ok(!isControlAccount(acct("1500", "Shop Equipment", "FIXED_ASSET")),
  "a fixed asset is postable — depreciation is the whole point of this screen");
ok(!isControlAccount(acct("5900", "Inventory Shrinkage", "COGS")),
  "shrinkage expense is postable even though Inventory is not");

/* The number rule must not leak onto a different account that merely looks
 * similar. 2301 is not 2300. */
ok(!isControlAccount(acct("2301", "Accrued Bonuses", "OTHER_CURRENT_LIABILITY")),
  "2301 is postable — the number rule is exact, not a prefix");

/* ── the refusal says what to do instead ──────────────────────────── */
const arRule = controlRuleFor(ar)!;
ok(arRule.insteadUse.includes("credit memo"), "the A/R refusal names the credit memo");
ok(describeRefusal(ar, arRule).includes("1200 Accounts Receivable"),
  "the refusal names the account");
ok(describeRefusal(ar, arRule).includes("trial balance"),
  "the refusal explains why a balanced entry is still wrong");
ok(controlRuleFor(ap)!.insteadUse.includes("Enter Bills"), "the A/P refusal names Enter Bills");
ok(controlRuleFor(inv)!.insteadUse.includes("Adjust Quantity"),
  "the Inventory refusal names Adjust Quantity");
ok(controlRuleFor(undep)!.insteadUse.includes("Record Deposits"),
  "the Undeposited Funds refusal names Record Deposits");

/* ── tier 2: banks warn, they do not block ────────────────────────── */
const bank = acct("1000", "Operating Checking", "BANK");
const payrollBank = acct("1020", "Payroll Checking", "BANK");
ok(!isControlAccount(bank), "a bank account is NOT refused — transfers are a real need");
ok(bankCaution(bank) !== null, "a bank account carries a caution");
ok(bankCaution(bank)!.includes("1000 Operating Checking"), "the caution names the account");
ok(bankCaution(bank)!.includes("unlabelled"),
  "the caution says what the reconciliation will show");
ok(bankCaution(payrollBank) !== null, "the payroll chequebook cautions too");
eq(bankCaution(acct("6000", "Wages Expense", "OPERATING_EXPENSE")), null,
  "an expense account carries no bank caution");
eq(bankCaution(acct("1010", "Counter Cash Drawer", "OTHER_CURRENT_ASSET")), null,
  "the cash drawer is not a bank subType, so no caution");

/* ── totals ───────────────────────────────────────────────────────── */
const T = (ls: [number, number][]) =>
  journalTotals(ls.map(([d, c]) => ({ accountNumber: "6000", debit: d, credit: c })));

eq(T([[100, 0], [0, 100]]).isBalanced, true, "100 against 100 balances");
eq(T([[100, 0], [0, 100]]).difference, 0, "and the difference is 0");
eq(T([[100, 0], [0, 99.99]]).isBalanced, false, "a cent out does not balance");
eq(T([[100, 0], [0, 99.99]]).difference, 0.01, "difference is debits less credits");
eq(T([[0, 100], [99.99, 0]]).difference, -0.01, "the sign says which side is short");
eq(T([[100, 0], [0, 60], [0, 40]]).isBalanced, true, "one debit against two credits balances");
eq(T([]).lineCount, 0, "no lines, no count");
eq(T([[0, 0], [0, 0]]).lineCount, 0, "blank rows are not lines");
eq(T([[0, 0], [5, 0], [0, 5]]).lineCount, 2, "only rows with an amount count");

/* Thirds: 100 split three ways cannot be done in exact cents, and the
 * entry must be refused rather than silently absorbed. */
eq(T([[100, 0], [0, 33.33], [0, 33.33], [0, 33.33]]).isBalanced, false,
  "33.33 three times does not make 100 — refused, not rounded away");
eq(T([[100, 0], [0, 33.34], [0, 33.33], [0, 33.33]]).isBalanced, true,
  "the largest-remainder split does balance");

/* Floating point must not decide it. 0.1 + 0.2 is the classic. */
eq(T([[0.1, 0], [0.2, 0], [0, 0.3]]).isBalanced, true,
  "0.1 + 0.2 balances against 0.3 — compared in cents, not in floats");

/* ── imbalance wording ────────────────────────────────────────────── */
eq(describeImbalance(0), null, "a balanced entry has nothing to say");
eq(describeImbalance(0.004), null, "sub-half-cent is silent");
ok(describeImbalance(50)!.startsWith("Credits are short by 50.00."),
  "debits exceeding credits means credits are short");
ok(describeImbalance(-50)!.startsWith("Debits are short by 50.00."),
  "and the other way round");
ok(describeImbalance(200)!.includes("100.00"),
  "a 200 difference suggests a 100 keyed into the wrong column");
ok(describeImbalance(90)!.includes("divides by 9"),
  "90 out suggests a transposition");
ok(!describeImbalance(50)!.includes("divides by 9"),
  "50 out does not — it is not a multiple of 9");
ok(describeImbalance(0.01)!.includes("short by 0.01"),
  "a one-cent difference is still named");
ok(!describeImbalance(0.01)!.includes("wrong column"),
  "and does not suggest a half-cent line");

/* ── shared hints ─────────────────────────────────────────────────── */
ok(looksTransposed(9), "9 looks transposed");
ok(looksTransposed(0.09), "9 cents looks transposed — compared in cents");
ok(looksTransposed(900), "900 looks transposed");
ok(!looksTransposed(0), "zero is not a transposition");
ok(!looksTransposed(50), "50 is not");
ok(looksTransposed(-9), "the sign does not matter");
eq(wrongSideAmount(200), 100, "half of 200");
eq(wrongSideAmount(0.01), null, "half a cent is not worth suggesting");
eq(wrongSideAmount(-200), 100, "sign does not matter here either");

/* ── shape validation ─────────────────────────────────────────────── */
const V = (ls: { accountNumber?: string | null; debit: number; credit: number }[]) =>
  validateJournalShape(ls);

eq(V([]).length, 1, "an empty entry is refused");
ok(V([])[0].includes("at least one line"), "and says so");
ok(V([{ accountNumber: "6000", debit: 100, credit: 0 }])
  .some((e) => e.includes("at least two lines")),
  "a single line is refused");
eq(V([
  { accountNumber: "6000", debit: 100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: 100 },
]), [], "a balanced two-line entry passes");

ok(V([
  { accountNumber: null, debit: 100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: 100 },
]).some((e) => e.includes("Line 1 has an amount but no account")),
  "an amount with no account is refused, by line number");

ok(V([
  { accountNumber: "6000", debit: 100, credit: 50 },
  { accountNumber: "1400", debit: 0, credit: 50 },
]).some((e) => e.includes("both a debit and a credit")),
  "a line with both columns filled is refused");

ok(V([
  { accountNumber: "6000", debit: -100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: -100 },
]).some((e) => e.includes("negative")),
  "a minus sign is refused with advice to swap columns");

ok(V([
  { accountNumber: "6000", debit: 100, credit: 0 },
  { accountNumber: "6000", debit: 0, credit: 100 },
]).some((e) => e.includes("moves nothing")),
  "an entry that debits and credits the same account is refused");

ok(V([
  { accountNumber: "6000", debit: 100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: 90 },
]).some((e) => e.includes("short by 10.00")),
  "an unbalanced entry is refused with the amount");

/* Blank trailing rows are normal in a grid and must not be complained about. */
eq(V([
  { accountNumber: "6000", debit: 100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: 100 },
  { accountNumber: null, debit: 0, credit: 0 },
  { accountNumber: null, debit: 0, credit: 0 },
]), [], "empty trailing rows are ignored");

/* More than one problem at once reports more than one. */
ok(V([
  { accountNumber: null, debit: 100, credit: 0 },
  { accountNumber: "1400", debit: 0, credit: 90 },
]).length >= 2, "a half-keyed entry reports every problem, not the first");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
