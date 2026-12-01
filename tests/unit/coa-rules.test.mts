/**
 * What may be changed about an account.
 *
 * A chart of accounts reads like reference data and is not. The posting
 * engine addresses accounts by literal number, the general journal decides
 * what may be hand-posted from the subType, and normal balance side comes
 * from the type — so each of the three fields is a way to make the books
 * wrong from a screen that looks administrative. These tests pin down which
 * changes are refused and, for the interesting ones, that the refusal says
 * why rather than just no.
 */
import {
  engineRoleOf,
  isEngineAccount,
  isProtected,
  numberShapeError,
  numberBlockError,
  subTypeError,
  singletonError,
  SINGLETON_SUBTYPES,
  SUBTYPES_FOR,
  editRefusals,
  lockedFields,
  deactivationRefusals,
  deletionRefusals,
  createRefusals,
} from "../../src/lib/coa-rules";
import { SYSTEM_ACCOUNTS } from "../../src/lib/ledger-accounts";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* ── protection is DERIVED from SYSTEM_ACCOUNTS ───────────────────── */

/* The whole point: every number the posting engine names is protected,
 * whether or not anyone remembered to tick isSystem on it. Five were not
 * flagged — 2300, 4300, 4950, 6000, 6900 — which is what this derivation
 * fixes. */
for (const n of Object.values(SYSTEM_ACCOUNTS)) {
  ok(isEngineAccount(n), n + " is protected because the engine names it");
  ok(
    isProtected({ number: n, isSystem: false }),
    n + " is protected even with isSystem FALSE — the flag is not trusted",
  );
}
ok(isEngineAccount("2300"), "2300 Accrued Payroll — unflagged in the seed, protected anyway");
ok(isEngineAccount("4300"), "4300 Core Charge Income — likewise");
ok(isEngineAccount("4950"), "4950 Interest Income — likewise");
ok(isEngineAccount("6000"), "6000 Wages — likewise");
ok(isEngineAccount("6900"), "6900 Bank Fees — likewise");

ok(!isEngineAccount("1400"), "1400 Prepaid Expenses is not an engine account");
ok(!isEngineAccount("6600"), "6600 is free — nothing posts there yet");
ok(isProtected({ number: "6600", isSystem: true }),
  "but the isSystem flag is still honoured when a deployment sets it");
ok(!isProtected({ number: "6600", isSystem: false }), "and an ordinary account is not protected");

eq(engineRoleOf("1200"), "accounts receivable", "the role is named for the message");
eq(engineRoleOf("2300"), "accrued payroll", "and for the unflagged ones too");
eq(engineRoleOf("6600"), null, "a free number has no role");

/* ── the number's shape and block ─────────────────────────────────── */
eq(numberShapeError("6600"), null, "four digits is a number");
ok(numberShapeError("660") !== null, "three digits is not");
ok(numberShapeError("66000") !== null, "five digits is not");
ok(numberShapeError("66a0") !== null, "letters are not");
ok(numberShapeError("") !== null, "nor is nothing");
eq(numberShapeError(" 6600 "), null, "surrounding space is tolerated");

eq(numberBlockError("6600", "EXPENSE"), null, "an expense at 6600 is in its block");
eq(numberBlockError("1520", "ASSET"), null, "an asset at 1520 likewise");
eq(numberBlockError("4950", "OTHER_INCOME"), null,
  "other income shares the 4000s with income — that is how 4950 is seeded");
eq(numberBlockError("6950", "OTHER_EXPENSE"), null, "and other expense shares the 6000s");
ok(numberBlockError("2500", "EXPENSE") !== null, "an expense at 2500 is refused");
ok(numberBlockError("2500", "EXPENSE")!.includes("6000–6999"),
  "and the refusal names the block it belongs in");
ok(numberBlockError("2500", "EXPENSE")!.includes("first digit"),
  "and says why the first digit matters");
ok(numberBlockError("1500", "LIABILITY") !== null, "a liability in the 1000s is refused");
ok(numberBlockError("5000", "INCOME") !== null, "income in the 5000s is refused");

/* ── subType must agree with type ─────────────────────────────────── */
eq(subTypeError("OPERATING_EXPENSE", "EXPENSE"), null, "an operating expense is an expense");
eq(subTypeError("FIXED_ASSET", "ASSET"), null, "a fixed asset is an asset");
eq(subTypeError("SALES_TAX_PAYABLE", "LIABILITY"), null, "sales tax payable is a liability");
eq(subTypeError("OTHER", "OTHER_EXPENSE"), null, "other/other is always allowed");
ok(subTypeError("INVENTORY", "LIABILITY") !== null, "a liability cannot be inventory");
ok(subTypeError("INVENTORY", "LIABILITY")!.includes("general journal"),
  "and the refusal explains that the journal reads the subType");
ok(subTypeError("BANK", "EXPENSE") !== null, "an expense cannot be a bank account");
ok(subTypeError("COGS", "EXPENSE") !== null,
  "COGS is its own type here, so it is not a subType of EXPENSE");

/* Every type must offer at least OTHER, or a type would be unusable. */
for (const [t, subs] of Object.entries(SUBTYPES_FOR)) {
  ok(subs.includes("OTHER"), t + " offers OTHER as a fallback subType");
}

/* ── singleton control subTypes ───────────────────────────────────── */
ok(SINGLETON_SUBTYPES.has("ACCOUNTS_RECEIVABLE"), "A/R is a singleton role");
ok(SINGLETON_SUBTYPES.has("ACCOUNTS_PAYABLE"), "so is A/P");
ok(SINGLETON_SUBTYPES.has("INVENTORY"), "so is Inventory");
ok(!SINGLETON_SUBTYPES.has("SALES_TAX_PAYABLE"),
  "sales tax payable is NOT — a fourth jurisdiction needs a fourth account");
ok(!SINGLETON_SUBTYPES.has("BANK"), "nor is BANK — there are three chequebooks");

eq(singletonError("ACCOUNTS_RECEIVABLE", null), null,
  "no refusal when no A/R account exists yet");
ok(singletonError("ACCOUNTS_RECEIVABLE", { number: "1200", name: "Accounts Receivable" }) !== null,
  "a second A/R account is refused");
ok(singletonError("ACCOUNTS_RECEIVABLE", { number: "1200", name: "Accounts Receivable" })!
  .includes("1200 Accounts Receivable"),
  "and the refusal names the one that already holds the role");
eq(singletonError("SALES_TAX_PAYABLE", { number: "2210", name: "State" }), null,
  "a fourth tax component is allowed even though three exist");

/* ── editing an existing account ──────────────────────────────────── */
const ar = { number: "1200", name: "Accounts Receivable", type: "ASSET", subType: "ACCOUNTS_RECEIVABLE", isSystem: true } as const;
const prepaid = { number: "1400", name: "Prepaid Expenses", type: "ASSET", subType: "OTHER_CURRENT_ASSET", isSystem: false } as const;
const fresh = { number: "6600", name: "Depreciation", type: "EXPENSE", subType: "OPERATING_EXPENSE", isSystem: false } as const;

/* The sharpest one: switching a control account's subType would turn the
 * general journal's protection off from the chart of accounts. */
{
  const r = editRefusals(ar, { number: "1200", type: "ASSET", subType: "OTHER_CURRENT_ASSET" }, { journalLineCount: 40 });
  ok(r.subType !== undefined, "A/R's subType cannot be changed");
  ok(r.subType!.includes("switching that control off"),
    "and the refusal names what that would actually achieve");
}
{
  const r = editRefusals(ar, { number: "1250", type: "ASSET", subType: "ACCOUNTS_RECEIVABLE" }, { journalLineCount: 40 });
  ok(r.number !== undefined, "A/R cannot be renumbered");
  ok(r.number!.includes("accounts receivable"), "and the refusal names the role it plays");
  ok(r.number!.includes("ledger-accounts.ts"), "and where the constant lives");
}
{
  const r = editRefusals(ar, { number: "1200", type: "LIABILITY", subType: "ACCOUNTS_RECEIVABLE" }, { journalLineCount: 40 });
  ok(r.type !== undefined, "A/R's type cannot be changed");
}

/* An ordinary account with postings: fields that would restate history are
 * fixed, but the name is not (renaming is always allowed). */
{
  const r = editRefusals(prepaid, { number: "1450", type: "ASSET", subType: "OTHER_CURRENT_ASSET" }, { journalLineCount: 3 });
  ok(r.number !== undefined, "a posted-to account cannot be renumbered");
  ok(r.number!.includes("3 posting(s)"), "and the refusal counts them");
}
{
  const r = editRefusals(prepaid, { number: "1400", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, { journalLineCount: 3 });
  ok(r.type !== undefined, "nor have its type changed");
  ok(r.type!.includes("flips which side"), "and the refusal says what that would do");
  ok(r.subType !== undefined, "nor its subType");
}

/* A brand-new account with nothing posted to it is fully editable — the
 * whole point, so a typo can be corrected rather than worked around. */
{
  const r = editRefusals(fresh, { number: "6610", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, { journalLineCount: 0 });
  eq(r, {}, "an unposted account can be renumbered freely");
}
{
  const r = editRefusals(fresh, { number: "1600", type: "ASSET", subType: "FIXED_ASSET" }, { journalLineCount: 0 });
  eq(r, {}, "and re-typed freely, before anything is posted to it");
}
{
  const r = editRefusals(prepaid, { number: "1400", type: "ASSET", subType: "OTHER_CURRENT_ASSET" }, { journalLineCount: 99 });
  eq(r, {}, "changing nothing is never refused, however much history there is");
}

/* ── locked fields: what the FORM needs to know ───────────────────── */
/*
 * A different question from editRefusals, and the reason it is separate.
 * An unchanged field is never refused, so asking editRefusals which fields
 * to disable returned nothing and the dialog presented A/R as fully
 * editable until the user typed into it. lockedFields answers "could this
 * ever change?" instead.
 */
{
  const l = lockedFields(ar, { journalLineCount: 40 });
  ok(l.number !== undefined, "A/R's number is locked before anyone types");
  ok(l.type !== undefined, "so is its type");
  ok(l.subType !== undefined, "and its subType");
  const r = editRefusals(ar, { number: ar.number, type: ar.type, subType: ar.subType }, { journalLineCount: 40 });
  eq(r, {}, "while editRefusals reports nothing for the SAME account unchanged");
}
{
  /* 2300 Accrued Payroll: unflagged in the seed, protected by derivation. */
  const payroll = { number: "2300", name: "Accrued Payroll", type: "LIABILITY", subType: "OTHER_CURRENT_LIABILITY", isSystem: false } as const;
  const l = lockedFields(payroll, { journalLineCount: 3 });
  ok(l.number !== undefined, "2300 is locked even though isSystem is false");
  ok(l.number!.includes("accrued payroll"), "and the reason names the role");
}
{
  const l = lockedFields(prepaid, { journalLineCount: 0 });
  eq(l, {}, "an ordinary account with no postings has nothing locked");
}
{
  const l = lockedFields(prepaid, { journalLineCount: 1 });
  ok(l.number !== undefined && l.type !== undefined && l.subType !== undefined,
    "one posting locks all three — the name is never locked");
}

/* ── deactivation ─────────────────────────────────────────────────── */
const noFacts = { journalLineCount: 0, balance: 0, references: [], childCount: 0 };

eq(deactivationRefusals(fresh, noFacts), [], "an unused ordinary account deactivates");
eq(deactivationRefusals({ ...fresh, isSystem: false }, { ...noFacts, journalLineCount: 12 }), [],
  "so does one with history, as long as its balance is nil — that is the normal case");
{
  const r = deactivationRefusals(fresh, { ...noFacts, balance: 125.5 });
  ok(r.length === 1, "a non-zero balance blocks deactivation");
  ok(r[0].includes("125.50"), "and the refusal names it");
  ok(r[0].includes("stays on the trial balance"),
    "and explains that hiding it would not remove it");
}
{
  const r = deactivationRefusals(ar, { ...noFacts, journalLineCount: 40 });
  ok(r.some((m) => m.includes("accounts receivable")), "A/R cannot be deactivated");
}
{
  const r = deactivationRefusals(fresh, {
    ...noFacts,
    references: [{ label: "items use it as their income account", count: 7 }],
  });
  ok(r.length === 1 && r[0].includes("7 items"),
    "an account still referenced elsewhere cannot be deactivated");
}
{
  const r = deactivationRefusals(fresh, { ...noFacts, childCount: 2 });
  ok(r.length === 1 && r[0].includes("2 subaccount"), "nor one with subaccounts");
}
/* Several reasons at once are all reported — fixing one at a time with a
 * fresh refusal each round is miserable. */
{
  const r = deactivationRefusals(ar, {
    journalLineCount: 40,
    balance: 900,
    references: [{ label: "items use it", count: 1 }],
    childCount: 1,
  });
  ok(r.length === 4, "every reason is reported at once, not just the first");
}

/* ── deletion is only for the never-used ──────────────────────────── */
eq(deletionRefusals(fresh, noFacts), [], "an account never posted to can be deleted");
{
  const r = deletionRefusals(fresh, { ...noFacts, journalLineCount: 1 });
  ok(r.length === 1, "a single posting is enough to forbid deletion");
  ok(r[0].includes("append-only"), "and the refusal says why deactivation is the answer");
}
{
  const r = deletionRefusals(ar, noFacts);
  ok(r.length === 1 && r[0].includes("accounts receivable"),
    "an engine account cannot be deleted even with no history");
}

/* ── creating ─────────────────────────────────────────────────────── */
eq(createRefusals({ number: "6600", name: "Depreciation Expense", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, null),
  [], "the depreciation expense account this chart is missing is accepted");
eq(createRefusals({ number: "1520", name: "Accumulated Depreciation", type: "ASSET", subType: "FIXED_ASSET" }, null),
  [], "and its contra-asset partner");
ok(createRefusals({ number: "1200", name: "Another A/R", type: "ASSET", subType: "OTHER_CURRENT_ASSET" }, null)
  .some((m) => m.includes("reserved")),
  "an engine account's number cannot be taken by a new account");
ok(createRefusals({ number: "2600", name: "Depreciation", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, null)
  .some((m) => m.includes("6000–6999")),
  "a new expense outside the 6000s is refused");
ok(createRefusals({ number: "6600", name: "X", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, null)
  .some((m) => m.includes("three characters")),
  "a one-letter name is refused");
ok(createRefusals({ number: "6600", name: "Depreciation", type: "EXPENSE", subType: "BANK" }, null)
  .some((m) => m.includes("not a kind of")),
  "a mismatched subType is refused");
/* Two problems at once, both reported. */
ok(createRefusals({ number: "2600", name: "X", type: "EXPENSE", subType: "BANK" }, null).length === 3,
  "a badly-formed new account reports every problem together");
/* A bad shape suppresses the block message, which would otherwise be
 * nonsense about a number that is not a number. */
{
  const r = createRefusals({ number: "66", name: "Depreciation", type: "EXPENSE", subType: "OPERATING_EXPENSE" }, null);
  ok(r.length === 1 && r[0].includes("four digits"),
    "a malformed number is reported on its own, not alongside a block complaint");
}

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
