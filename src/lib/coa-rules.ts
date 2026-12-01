import type { AccountType, AccountSubType } from "@prisma/client";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";

/**
 * What may be changed about an account, and what may not.
 *
 * A chart of accounts looks like reference data — a list of names and
 * numbers someone maintains. It is not. Three things in this system are
 * keyed to it, and each breaks differently:
 *
 *   1. THE POSTING ENGINE ADDRESSES ACCOUNTS BY NUMBER. `SYSTEM_ACCOUNTS`
 *      maps a role to a literal string: A/R is "1200", not "the account
 *      whose subType is ACCOUNTS_RECEIVABLE". Renumber 1200 and every
 *      invoice stops posting.
 *
 *   2. THE GENERAL JOURNAL'S CONTROL RULE KEYS ON subType. Change 1200's
 *      subType away from ACCOUNTS_RECEIVABLE and hand-posting to A/R is
 *      silently permitted again — a two-step route around a control, which
 *      is the worst kind because neither step looks like the thing.
 *
 *   3. NORMAL BALANCE SIDE COMES FROM `type`. Change an account's type and
 *      its balance flips sides on the trial balance and in the ledger,
 *      restating every period that account has ever appeared in.
 *
 * So the rules below are not fussiness about data entry. Each one is a way
 * the books can be made wrong from a screen that looks administrative.
 */

/* ── which accounts the engine itself depends on ───────────────────── */

/*
 * DERIVED, not a second list.
 *
 * `Account.isSystem` exists and is documented as "true for system accounts
 * the posting engine depends on". It was wrong for five of them — 2300
 * Accrued Payroll, 4300 Core Charge Income, 4950 Interest Income, 6000
 * Wages and 6900 Bank Fees were all addressed by number in
 * SYSTEM_ACCOUNTS and all unflagged. Nothing could edit an account before
 * this module existed, so nothing noticed.
 *
 * Reading the protection out of SYSTEM_ACCOUNTS instead of out of the flag
 * means the two cannot disagree: adding a role to SYSTEM_ACCOUNTS protects
 * its account the same moment, with nobody remembering to tick a box. The
 * flag is still honoured, for accounts a deployment marks itself.
 */
const ENGINE_NUMBERS: ReadonlySet<string> = new Set(Object.values(SYSTEM_ACCOUNTS));

/** The role this account plays in the posting engine, or null. */
export function engineRoleOf(number: string): string | null {
  for (const [role, n] of Object.entries(SYSTEM_ACCOUNTS)) {
    if (n === number) return role.toLowerCase().replace(/_/g, " ");
  }
  return null;
}

export function isEngineAccount(number: string): boolean {
  return ENGINE_NUMBERS.has(number);
}

/** Protected either by the engine depending on it, or by its own flag. */
export function isProtected(a: { number: string; isSystem: boolean }): boolean {
  return isEngineAccount(a.number) || a.isSystem;
}

/* ── the number, and the block it must sit in ──────────────────────── */

/*
 * The leading digit is not decoration. Two things read it: anyone looking
 * at a report expects 1xxx to be an asset, and the e2e suites' balance
 * reader derives an account's normal side from the first digit (because a
 * trial balance shows a negative balance in the opposite column, so the
 * column alone is not enough). An expense numbered 2500 would be read as
 * credit-normal there and every delta assertion about it would be
 * backwards — silently, which is how that helper's own docstring describes
 * the two traps already hit in this suite.
 *
 * All 35 seeded accounts satisfy this, so it is enforced with nothing
 * grandfathered.
 */
export const LEADING_DIGIT: Record<AccountType, string> = {
  ASSET: "1",
  LIABILITY: "2",
  EQUITY: "3",
  INCOME: "4",
  OTHER_INCOME: "4",
  COST_OF_GOODS_SOLD: "5",
  EXPENSE: "6",
  OTHER_EXPENSE: "6",
};

export const TYPE_BLOCK_LABEL: Record<AccountType, string> = {
  ASSET: "1000–1999",
  LIABILITY: "2000–2999",
  EQUITY: "3000–3999",
  INCOME: "4000–4999",
  OTHER_INCOME: "4000–4999",
  COST_OF_GOODS_SOLD: "5000–5999",
  EXPENSE: "6000–6999",
  OTHER_EXPENSE: "6000–6999",
};

export function numberShapeError(number: string): string | null {
  const n = number.trim();
  if (!/^[0-9]{4}$/.test(n)) {
    return "An account number is four digits, like 6600.";
  }
  return null;
}

export function numberBlockError(number: string, type: AccountType): string | null {
  const n = number.trim();
  if (n[0] !== LEADING_DIGIT[type]) {
    return (
      "A " +
      type.toLowerCase().replace(/_/g, " ") +
      " account belongs in " +
      TYPE_BLOCK_LABEL[type] +
      ", not at " +
      n +
      ". Reports group by the block, and the test suites read an account's " +
      "normal balance side from its first digit."
    );
  }
  return null;
}

/* ── subType must agree with type ──────────────────────────────────── */

export const SUBTYPES_FOR: Record<AccountType, AccountSubType[]> = {
  ASSET: ["BANK", "ACCOUNTS_RECEIVABLE", "INVENTORY", "OTHER_CURRENT_ASSET", "FIXED_ASSET", "OTHER"],
  LIABILITY: [
    "ACCOUNTS_PAYABLE",
    "CREDIT_CARD",
    "SALES_TAX_PAYABLE",
    "OTHER_CURRENT_LIABILITY",
    "LONG_TERM_LIABILITY",
    "OTHER",
  ],
  EQUITY: ["EQUITY", "RETAINED_EARNINGS", "OTHER"],
  INCOME: ["SALES_INCOME", "SERVICE_INCOME", "OTHER"],
  OTHER_INCOME: ["OTHER"],
  COST_OF_GOODS_SOLD: ["COGS", "OTHER"],
  EXPENSE: ["OPERATING_EXPENSE", "OTHER"],
  OTHER_EXPENSE: ["OTHER"],
};

export function subTypeError(subType: AccountSubType, type: AccountType): string | null {
  if (!SUBTYPES_FOR[type].includes(subType)) {
    return (
      subType.toLowerCase().replace(/_/g, " ") +
      " is not a kind of " +
      type.toLowerCase().replace(/_/g, " ") +
      " account. The general journal decides what may be posted by hand " +
      "from the subType, so a mismatched one refuses the right account for " +
      "the wrong reason."
    );
  }
  return null;
}

/*
 * SINGLETON CONTROL SUBTYPES.
 *
 * There can be exactly one A/R account, one A/P account and one Inventory
 * account, because the posting engine posts to "1200", "2000" and "1300"
 * by name. A second account carrying one of those subTypes would be
 * refused by the general journal — correctly, by the letter of the rule —
 * while nothing whatsoever derived its balance, so the refusal would be
 * explaining a subledger that does not exist.
 *
 * SALES_TAX_PAYABLE is deliberately NOT in this set: the system supports a
 * component account per jurisdiction and adding a fourth is a documented
 * need. BANK is not either — there are three chequebooks already.
 */
export const SINGLETON_SUBTYPES: ReadonlySet<AccountSubType> = new Set<AccountSubType>([
  "ACCOUNTS_RECEIVABLE",
  "ACCOUNTS_PAYABLE",
  "INVENTORY",
]);

export function singletonError(
  subType: AccountSubType,
  existing: { number: string; name: string } | null,
): string | null {
  if (!SINGLETON_SUBTYPES.has(subType)) return null;
  if (!existing) return null;
  return (
    existing.number +
    " " +
    existing.name +
    " already holds that role, and the posting engine addresses it by " +
    "number. A second one would be refused by the general journal while " +
    "nothing derived its balance. Use a subaccount of it, or " +
    "another-current-asset, if what you want is a separate tally."
  );
}

/* ── what an existing account's history forbids ────────────────────── */

/** Everything the rules below need to know about an account's history. */
export interface AccountFacts {
  journalLineCount: number;
  /** Non-zero means the account still carries a balance. */
  balance: number;
  /** Rows elsewhere that name this account and would break without it. */
  references: { label: string; count: number }[];
  childCount: number;
}

export interface AccountShape {
  number: string;
  name: string;
  type: AccountType;
  subType: AccountSubType;
  isSystem: boolean;
}

/**
 * Why a proposed edit is refused. One entry per field, so the form can put
 * each message against the control it belongs to.
 */
export interface EditRefusals {
  number?: string;
  type?: string;
  subType?: string;
}

/*
 * PER-FIELD LOCK REASONS.
 *
 * Two callers ask two different questions and both need the same answer.
 * The server asks "is this change refused?" — which only matters when the
 * field is actually changing. The form asks "could this field ever be
 * changed?", so it can disable the input and show the reason beside it
 * before anyone types.
 *
 * Deriving the second from the first does not work: an unchanged field is
 * never refused, so a dialog opened on A/R saw no refusals at all and
 * presented every field as editable. The reasons therefore live here,
 * independent of whether a change is proposed, and `editRefusals` applies
 * them only to the fields that moved.
 */

export function numberLockReason(
  current: AccountShape,
  facts: Pick<AccountFacts, "journalLineCount">,
): string | null {
  const role = engineRoleOf(current.number);
  if (role) {
    return (
      current.number +
      " is the account this system posts " +
      role +
      " to, addressed by that literal number. Renumbering it stops every " +
      "posting that uses it. If the chart must change, the constant in " +
      "ledger-accounts.ts has to change with it, in a deployment that " +
      "migrates the data."
    );
  }
  if (current.isSystem) {
    return current.number + " is marked as a system account, so its number is fixed.";
  }
  if (facts.journalLineCount > 0) {
    return (
      "This account already has " +
      facts.journalLineCount +
      " posting(s) against it. Renumbering it rewrites how every one of " +
      "them reads on a report that was already filed. Make a new account " +
      "and deactivate this one."
    );
  }
  return null;
}

export function typeLockReason(
  current: AccountShape,
  facts: Pick<AccountFacts, "journalLineCount">,
): string | null {
  if (engineRoleOf(current.number) || current.isSystem) {
    return "A system account's type is fixed.";
  }
  if (facts.journalLineCount > 0) {
    return (
      "Changing the type flips which side of the trial balance this " +
      "account's balance sits on, restating every period it has appeared " +
      "in. It has " +
      facts.journalLineCount +
      " posting(s), so the type is fixed."
    );
  }
  return null;
}

export function subTypeLockReason(
  current: AccountShape,
  facts: Pick<AccountFacts, "journalLineCount">,
): string | null {
  if (engineRoleOf(current.number) || current.isSystem) {
    return (
      "A system account's subType is fixed. The general journal decides " +
      "what may be hand-posted from it, so changing it here would be a " +
      "way of switching that control off from the chart of accounts."
    );
  }
  if (facts.journalLineCount > 0) {
    return (
      "This account has postings against it, and the subType is what the " +
      "general journal reads to decide whether it may be hand-posted. " +
      "Changing it after the fact changes the rules retrospectively."
    );
  }
  return null;
}

/**
 * Which fields of this account can never be changed, and why. What the
 * form needs in order to disable an input rather than let someone type
 * into it and be refused on submit.
 */
export function lockedFields(
  current: AccountShape,
  facts: Pick<AccountFacts, "journalLineCount">,
): EditRefusals {
  const out: EditRefusals = {};
  const n = numberLockReason(current, facts);
  const t = typeLockReason(current, facts);
  const st = subTypeLockReason(current, facts);
  if (n) out.number = n;
  if (t) out.type = t;
  if (st) out.subType = st;
  return out;
}

/**
 * Why a proposed edit is refused — the locks above, applied only to the
 * fields that actually changed. Changing nothing is never refused, however
 * locked the account is.
 */
export function editRefusals(
  current: AccountShape,
  next: Pick<AccountShape, "number" | "type" | "subType">,
  facts: Pick<AccountFacts, "journalLineCount">,
): EditRefusals {
  const locks = lockedFields(current, facts);
  const out: EditRefusals = {};
  if (next.number.trim() !== current.number && locks.number) out.number = locks.number;
  if (next.type !== current.type && locks.type) out.type = locks.type;
  if (next.subType !== current.subType && locks.subType) out.subType = locks.subType;
  return out;
}

/** Why this account cannot be deactivated, or an empty list. */
export function deactivationRefusals(
  a: AccountShape,
  facts: AccountFacts,
): string[] {
  const out: string[] = [];
  const role = engineRoleOf(a.number);

  if (role) {
    out.push(
      a.number +
        " is where this system posts " +
        role +
        ". Deactivating it would leave those postings nowhere to go.",
    );
  } else if (a.isSystem) {
    out.push(a.number + " is marked as a system account.");
  }

  if (Math.round(facts.balance * 100) !== 0) {
    out.push(
      "It still carries a balance of " +
        facts.balance.toFixed(2) +
        ". An inactive account stays on the trial balance — a balance " +
        "cannot be hidden — but nothing can be posted to it, so that " +
        "balance could never be cleared. Move it out with a journal entry " +
        "first.",
    );
  }

  for (const r of facts.references) {
    if (r.count > 0) {
      out.push(
        r.count + " " + r.label + " still name this account and would fail to post without it.",
      );
    }
  }

  if (facts.childCount > 0) {
    out.push(
      "It has " + facts.childCount + " subaccount(s). Deactivate those first.",
    );
  }

  return out;
}

/**
 * Why this account cannot be deleted.
 *
 * Deletion is only ever allowed for an account that has never been used —
 * a typo made and noticed. Anything with a single posting against it is
 * deactivated instead, because deleting it would orphan a line in a ledger
 * that is supposed to be append-only.
 */
export function deletionRefusals(a: AccountShape, facts: AccountFacts): string[] {
  const out: string[] = [];
  const role = engineRoleOf(a.number);

  if (role) {
    out.push(a.number + " is the " + role + " account the posting engine uses.");
  } else if (a.isSystem) {
    out.push(a.number + " is marked as a system account.");
  }

  if (facts.journalLineCount > 0) {
    out.push(
      "It has " +
        facts.journalLineCount +
        " posting(s) against it. The ledger is append-only, so an account " +
        "that has been posted to is deactivated, never deleted — deleting " +
        "it would leave journal lines pointing at nothing.",
    );
  }

  if (Math.round(facts.balance * 100) !== 0) {
    out.push("It carries a balance of " + facts.balance.toFixed(2) + ".");
  }

  for (const r of facts.references) {
    if (r.count > 0) {
      out.push(r.count + " " + r.label + " still name this account.");
    }
  }

  if (facts.childCount > 0) {
    out.push("It has " + facts.childCount + " subaccount(s).");
  }

  return out;
}

/** Full validation of a proposed NEW account. */
export function createRefusals(
  next: { number: string; name: string; type: AccountType; subType: AccountSubType },
  existingSingleton: { number: string; name: string } | null,
): string[] {
  const out: string[] = [];
  const shape = numberShapeError(next.number);
  if (shape) {
    out.push(shape);
  } else {
    const block = numberBlockError(next.number, next.type);
    if (block) out.push(block);
    if (isEngineAccount(next.number.trim())) {
      out.push(
        next.number.trim() +
          " is reserved: it is the " +
          engineRoleOf(next.number.trim()) +
          " account the posting engine addresses by number.",
      );
    }
  }
  if (next.name.trim().length < 3) {
    out.push("Give the account a name of at least three characters.");
  }
  const sub = subTypeError(next.subType, next.type);
  if (sub) out.push(sub);
  const single = singletonError(next.subType, existingSingleton);
  if (single) out.push(single);
  return out;
}
