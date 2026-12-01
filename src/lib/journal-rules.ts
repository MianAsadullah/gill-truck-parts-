import { round2, sumMoney } from "@/lib/money";
import { looksTransposed, wrongSideAmount } from "@/lib/difference-hints";

/**
 * What a hand-written journal entry is allowed to touch.
 *
 * A manual entry is the one posting in this system with no document behind
 * it, which makes it the only posting that can contradict the rest of the
 * books rather than describe them. Two tiers of account need protecting,
 * for two different reasons.
 *
 * TIER 1 — DERIVED CONTROL ACCOUNTS. REFUSED.
 * -------------------------------------------
 * The balance of 1200 Accounts Receivable is not an opinion; it is the sum
 * of open invoices less credits and payments, and `npm run verify`
 * recomputes exactly that and compares. The same holds for 2000 against
 * bills, 2300 against the payroll subledger, 1300 against item carrying
 * cost, and the sales-tax accounts against the tax lines of the documents
 * that charged them.
 *
 * A manual debit to 1200 therefore does not "adjust A/R". It makes the
 * control account disagree with the subledger, which means next month's
 * statement run and this project's own reconciliation both become wrong,
 * and the trial balance still balances the whole time. Nothing on screen
 * looks broken. Every one of these accounts already has a door that keeps
 * the subledger and the control account in step — a credit memo, a bill, a
 * supplier credit — so the refusal names it rather than just saying no.
 *
 * TIER 2 — BANK ACCOUNTS. ALLOWED, WITH A WARNING.
 * ------------------------------------------------
 * A bank account is not derived from a subledger, so a manual entry does
 * not corrupt anything. But the bank reconciliation lists journal lines and
 * labels each with the cheque or deposit that produced it, and a manual
 * line has none — so it appears on the worksheet as an unlabelled amount
 * that whoever reconciles has to take on trust.
 *
 * This is deliberately a warning and not a refusal: moving money from
 * operating to payroll is a real, fortnightly need, and there is no
 * Transfer Funds screen yet. Blocking the only door available would make
 * the module useless for the thing a two-chequebook shop most needs it for.
 */

export type SubType = string;

export interface AccountLike {
  number: string;
  name: string;
  subType: SubType;
}

export interface ControlRule {
  /** What keeps this account's balance true. */
  provedBy: string;
  /** The door that keeps subledger and control account in step. */
  insteadUse: string;
  href: string | null;
}

/*
 * Keyed on subType, not on account number, on purpose. The seed ships three
 * sales-tax component accounts (2210/2220/2230) and a shop that adds a
 * fourth gets the same protection without anyone remembering to extend a
 * list here. Two accounts are identified by number because their subType is
 * a generic one that other, perfectly postable accounts also use.
 */
const BY_SUBTYPE: Record<string, ControlRule> = {
  ACCOUNTS_RECEIVABLE: {
    provedBy: "open invoices, less credit memos and payments applied to them",
    insteadUse:
      "an invoice, a credit memo, or Receive Payments — a credit memo is how a " +
      "bad debt or a billing error comes off a customer's balance",
    href: "/dashboard/credit-memos/new",
  },
  ACCOUNTS_PAYABLE: {
    provedBy: "open bills, less supplier credits and cheques applied to them",
    insteadUse: "Enter Bills, a supplier credit, or Pay Bills",
    href: "/dashboard/bills/new",
  },
  INVENTORY: {
    provedBy: "the carrying cost of every item on hand",
    insteadUse:
      "Receive Items against a purchase order, or Adjust Quantity on Hand, " +
      "which posts the value difference to shrinkage",
    href: "/dashboard/items/adjust",
  },
  SALES_TAX_PAYABLE: {
    provedBy: "the tax lines of the invoices and credits that charged it",
    insteadUse:
      "the tax code on an invoice or credit memo; to pay a return, write a " +
      "cheque to the authority",
    href: "/dashboard/cheques/new",
  },
};

const BY_NUMBER: Record<string, ControlRule> = {
  // Undeposited Funds. subType OTHER_CURRENT_ASSET, which Prepaid Expenses
  // also uses and which is freely postable, so this one goes by number.
  "1100": {
    provedBy: "customer payments taken but not yet included in a bank deposit",
    insteadUse: "Receive Payments, then Record Deposits to bank the batch",
    href: "/dashboard/deposits",
  },
  // Accrued Payroll. subType OTHER_CURRENT_LIABILITY, likewise shared.
  "2300": {
    provedBy: "the payroll subledger — what is owed to each employee",
    insteadUse:
      "the payroll accrual, which writes the employee rows and the liability " +
      "together; a cheque settles what is already accrued",
    href: "/dashboard/cheques/new",
  },
};

/** The tier-1 rule for an account, or null if it may be posted to freely. */
export function controlRuleFor(account: AccountLike): ControlRule | null {
  return BY_NUMBER[account.number] ?? BY_SUBTYPE[account.subType] ?? null;
}

/** True when a manual entry may not touch this account at all. */
export function isControlAccount(account: AccountLike): boolean {
  return controlRuleFor(account) !== null;
}

/** The tier-2 caution for a bank account, or null. */
export function bankCaution(account: AccountLike): string | null {
  if (account.subType !== "BANK") return null;
  return (
    account.number +
    " " +
    account.name +
    " is reconciled against a bank statement. A manual line has no cheque or " +
    "deposit behind it, so it will appear on the worksheet as an unlabelled " +
    "amount. For a payment use Write Cheques; for takings use Record Deposits; " +
    "for a fee or interest found on the statement use the reconciliation itself."
  );
}

/** Explains the refusal in one sentence, ready to show. */
export function describeRefusal(account: AccountLike, rule: ControlRule): string {
  return (
    account.number +
    " " +
    account.name +
    " cannot be posted to by hand: its balance is proved against " +
    rule.provedBy +
    ", and a manual line would make the two disagree while the trial balance " +
    "still balanced. Use " +
    rule.insteadUse +
    "."
  );
}

/* ── the arithmetic ────────────────────────────────────────────────── */

export interface JournalLineLike {
  accountNumber?: string | null;
  debit: number;
  credit: number;
}

export interface JournalTotals {
  debit: number;
  credit: number;
  /** Debits less credits. Signed, so the form can say which side is short. */
  difference: number;
  isBalanced: boolean;
  /** Lines carrying an amount. A blank row is not a line. */
  lineCount: number;
}

export function journalTotals(lines: JournalLineLike[]): JournalTotals {
  const live = lines.filter(
    (l) => round2(l.debit) !== 0 || round2(l.credit) !== 0,
  );
  const debit = sumMoney(live.map((l) => round2(l.debit)));
  const credit = sumMoney(live.map((l) => round2(l.credit)));
  const difference = round2(debit - credit);
  return {
    debit,
    credit,
    difference,
    // Same tolerance and the same cents comparison the ledger uses, so the
    // form cannot call an entry balanced that postJournalEntry will refuse.
    isBalanced: Math.round(debit * 100) === Math.round(credit * 100),
    lineCount: live.length,
  };
}

/**
 * What to say about an entry that does not balance. Names the short side,
 * then offers the two arithmetic hints that cover most keying slips.
 */
export function describeImbalance(difference: number): string | null {
  const d = round2(Math.abs(difference));
  if (d < 0.005) return null;

  const shortSide = difference > 0 ? "Credits" : "Debits";
  const parts = [shortSide + " are short by " + d.toFixed(2) + "."];

  const half = wrongSideAmount(d);
  if (half !== null) {
    parts.push(
      "An amount of " +
        half.toFixed(2) +
        " keyed into the wrong column would do exactly this.",
    );
  }
  if (looksTransposed(d)) {
    parts.push(
      "It also divides by 9, the signature of two transposed digits — 54 keyed for 45.",
    );
  }
  return parts.join(" ");
}

/**
 * Shape checks that do not need the database, so the form can refuse before
 * a round trip and the action can refuse again without trusting the form.
 * Returns every problem, not the first — a half-keyed entry usually has
 * more than one.
 */
export function validateJournalShape(lines: JournalLineLike[]): string[] {
  const errors: string[] = [];
  const live = lines.filter(
    (l) => round2(l.debit) !== 0 || round2(l.credit) !== 0,
  );

  if (live.length === 0) {
    errors.push("An entry needs at least one line with an amount on it.");
    return errors;
  }
  if (live.length < 2) {
    errors.push(
      "An entry needs at least two lines — one account debited and another " +
        "credited. A single-line entry cannot balance.",
    );
  }

  for (const [i, l] of live.entries()) {
    const n = i + 1;
    if (!l.accountNumber) {
      errors.push("Line " + n + " has an amount but no account.");
    }
    if (round2(l.debit) < 0 || round2(l.credit) < 0) {
      errors.push(
        "Line " + n + " is negative. Use the other column instead of a minus sign.",
      );
    }
    if (round2(l.debit) !== 0 && round2(l.credit) !== 0) {
      errors.push("Line " + n + " has both a debit and a credit.");
    }
  }

  const accounts = live.map((l) => l.accountNumber).filter(Boolean);
  if (accounts.length > 1 && new Set(accounts).size === 1) {
    errors.push(
      "Every line posts to " +
        accounts[0] +
        ". That balances and moves nothing; at least two different accounts " +
        "are needed for the entry to mean anything.",
    );
  }

  const totals = journalTotals(live);
  if (!totals.isBalanced) {
    errors.push(describeImbalance(totals.difference)!);
  }

  return errors;
}
