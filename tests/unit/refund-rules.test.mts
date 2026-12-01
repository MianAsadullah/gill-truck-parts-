/**
 * Refunding a credit memo.
 *
 * A refund returns the part of a credit that has NOT been applied to
 * invoices, so most of this file is about which states can be paid back
 * and which cannot — and about the boundary where a partly-applied credit
 * still has something left in it.
 */
import {
  refundableAmount,
  refundRefusals,
  refundLineDescription,
} from "../../src/lib/refund-rules";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

const memo = (over: Partial<Parameters<typeof refundRefusals>[0]> = {}) => ({
  status: "OPEN",
  total: 400,
  amountApplied: 0,
  refundedAt: null,
  voidedAt: null,
  postedAt: new Date(2026, 10, 1),
  ...over,
});

/* ── how much is refundable ───────────────────────────────────────── */
eq(refundableAmount({ total: 400, amountApplied: 0 }), 400, "nothing applied, all of it");
eq(refundableAmount({ total: 400, amountApplied: 150 }), 250, "part applied, the rest");
eq(refundableAmount({ total: 400, amountApplied: 400 }), 0, "fully applied, nothing");
eq(refundableAmount({ total: 400, amountApplied: 450 }), 0,
  "over-applied is floored at nil — refunding a negative would make the cheque a deposit");
eq(refundableAmount({ total: 0.03, amountApplied: 0.01 }), 0.02, "cents");
eq(refundableAmount({ total: 0.3, amountApplied: 0.1 }), 0.2,
  "0.30 − 0.10 is 0.20, not 0.19999999999999998");

/* ── what can be refunded ─────────────────────────────────────────── */
eq(refundRefusals(memo()), [], "a posted, unapplied credit can be refunded");
eq(refundRefusals(memo({ amountApplied: 150 })), [],
  "so can a partly-applied one — the unapplied part is what comes back");
eq(refundRefusals(memo({ status: "APPLIED", amountApplied: 400 })).length, 1,
  "a fully-applied credit cannot");
ok(refundRefusals(memo({ status: "APPLIED", amountApplied: 400 }))[0].includes("nothing left"),
  "and says there is nothing left to pay back");
ok(refundRefusals(memo({ status: "APPLIED", amountApplied: 400 }))[0].includes("400.00"),
  "naming the credit it is talking about");

/* A draft has not credited the customer yet. */
{
  const r = refundRefusals(memo({ status: "DRAFT", postedAt: null }));
  eq(r.length, 1, "a draft credit cannot be refunded");
  ok(r[0].includes("Post it first"), "and is told to post it first");
}
/* Posted status but no postedAt, or vice versa — either is enough. */
ok(refundRefusals(memo({ postedAt: null })).length === 1,
  "no posting timestamp is enough to refuse it");
ok(refundRefusals(memo({ status: "DRAFT" })).length === 1,
  "and so is a DRAFT status on its own");

/* Void and already-refunded are each refused once, and short-circuit. */
{
  const r = refundRefusals(memo({ status: "VOID", voidedAt: new Date() }));
  eq(r.length, 1, "a voided credit is refused");
  ok(r[0].includes("voided"), "saying so");
}
{
  const r = refundRefusals(memo({ status: "REFUNDED", refundedAt: new Date() }));
  eq(r.length, 1, "an already-refunded credit is refused");
  ok(r[0].includes("already been refunded"), "saying so");
}
/* refundedAt set without the status having caught up still counts. */
ok(refundRefusals(memo({ refundedAt: new Date(2026, 10, 5) })).length === 1,
  "a refund timestamp alone is enough — the status is not the only record");

/* A draft refund cheque already waiting is its own refusal, and is
 * reported alongside anything else rather than instead of it. */
{
  const r = refundRefusals(memo(), { pendingChequeNumber: "6504" });
  eq(r.length, 1, "a pending refund cheque blocks a second one");
  ok(r[0].includes("6504"), "and names the cheque to print or void");
}
{
  const r = refundRefusals(memo({ status: "APPLIED", amountApplied: 400 }), {
    pendingChequeNumber: "6504",
  });
  eq(r.length, 2, "two problems are both reported");
}
/* Void short-circuits: no point listing a pending cheque for a dead memo. */
{
  const r = refundRefusals(memo({ status: "VOID", voidedAt: new Date() }), {
    pendingChequeNumber: "6504",
  });
  eq(r.length, 1, "a voided credit reports only that");
}

/* ── the stub description ─────────────────────────────────────────── */
eq(refundLineDescription("CM-00007"), "Refund of credit memo CM-00007",
  "the cheque stub names the credit memo");
ok(refundLineDescription("CM-00007").includes("CM-00007"),
  "so a customer holding three credits knows which one they were paid for");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
