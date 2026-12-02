"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2, sumMoney } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { postJournalEntry, SYSTEM_ACCOUNTS } from "@/lib/ledger";
import { amountInWords } from "@/lib/amount-in-words";
import {
  buildChequeJournalLines,
  computeChequeTotals,
  chequeLineTotal,
  describeDuplicateRisk,
  reverseJournalLines,
  ChequeBalanceError,
} from "@/lib/cheque-math";
import type { ActionResult } from "@/lib/validation/invoice";
import {
  chequeFormSchema,
  voidChequeSchema,
  chequeTemplateSchema,
  type ChequeFormValues,
  type VoidChequeValues,
  type ChequeTemplateValues,
} from "@/lib/validation/cheques";
import { parseFormDate } from "@/lib/validation/purchasing";

/**
 * Cheque writing (CHQ).
 *
 * WHY A CHEQUE NEVER INVENTS AN AMOUNT
 * ------------------------------------
 * Every stub line points at something the books already know about: a bill
 * (a payable), a payroll entry (accrued net pay), or an expense account (a
 * direct disbursement). Printing therefore credits the bank and debits those
 * same obligations. There is no path here that creates a liability, which is
 * what keeps the cheque register reconcilable against A/P and payroll
 * without a second source of truth.
 *
 * WHERE DOUBLE PAYMENT IS STOPPED
 * -------------------------------
 *   1. `@@unique([bankAccountId, chequeNumber])` — the database refuses a
 *      reused number outright, including under concurrency.
 *   2. Balances are re-read FOR UPDATE *inside* the posting transaction and
 *      re-checked against the allocation. A balance read before the
 *      transaction is a time-of-check/time-of-use bug: two users on two
 *      terminals can both see 1,000 outstanding and both pay it.
 *   3. Posting flips DRAFT -> PRINTED with a conditional update and asserts
 *      the row count, so a double-submitted form posts once.
 *   4. A near-identical recent cheque raises a warning the user must
 *      acknowledge. Deliberately a warning: paying the same retainer twice
 *      in a month is legitimate, so this is judgement, not an invariant.
 */

function fieldErrorsFrom(issues: { path: (string | number)[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.join(".");
    if (!out[path]) out[path] = issue.message;
  }
  return out;
}

async function guard(
  perm: (typeof PERM)[keyof typeof PERM],
): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to perform this action." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

/** Window in which an identical payee+amount counts as suspicious. */
const DUPLICATE_WINDOW_DAYS = 14;

/**
 * Account subtypes that a cheque line may never debit directly, because a
 * subledger owns them: A/R, A/P, inventory, and the bank itself. Each has a
 * reconciliation elsewhere in the system that a direct hit would break.
 */
const SUBLEDGER_CONTROLLED = new Set([
  "BANK",
  "ACCOUNTS_RECEIVABLE",
  "ACCOUNTS_PAYABLE",
  "INVENTORY",
]);

export interface SaveChequeResult {
  chequeId: string;
  chequeNumber: number;
  amount: number;
  posted: boolean;
  /** Set when the save was refused pending the user's confirmation. */
  duplicateWarning?: string;
}

/* ═══════════════════════════════════════════════════ prepare / post ═══ */

/**
 * Create a cheque and, when `print` is set, post it in the same transaction.
 *
 * Saving a draft moves no money: it reserves nothing, posts nothing and can
 * be edited or deleted. Printing is the irreversible step, so everything
 * that must hold true is asserted inside the transaction that performs it.
 */
export async function saveCheque(
  input: ChequeFormValues,
  options: { print: boolean },
): Promise<ActionResult<SaveChequeResult>> {
  const g = await guard(
    options.print ? PERM.BANKING_PRINT_CHEQUE : PERM.BANKING_WRITE_CHEQUE,
  );
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = chequeFormSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  const paymentDate = parseFormDate(form.paymentDate);
  if (!paymentDate) return { ok: false, error: "Enter a valid payment date." };

  const totals = computeChequeTotals(form.lines);
  if (totals.total <= 0) {
    return { ok: false, error: "A cheque must be for more than zero." };
  }


  /* ── bank account, payee, template ────────────────────────────────── */

  const bank = await prisma.bankAccount.findUnique({
    where: { id: form.bankAccountId },
    include: { account: { select: { id: true, number: true, name: true } } },
  });
  if (!bank) return { ok: false, error: "That bank account no longer exists." };
  if (!bank.isActive) {
    return { ok: false, error: "That bank account is closed." };
  }

  let payeeName = "";
  if (form.payeeType === "VENDOR") {
    const vendor = await prisma.vendor.findUnique({
      where: { id: form.vendorId! },
      select: { companyName: true, isActive: true },
    });
    if (!vendor) return { ok: false, error: "That vendor no longer exists." };
    payeeName = vendor.companyName;
  } else if (form.payeeType === "EMPLOYEE") {
    const employee = await prisma.user.findUnique({
      where: { id: form.employeeId! },
      select: { fullName: true },
    });
    if (!employee) return { ok: false, error: "That employee no longer exists." };
    payeeName = employee.fullName;
  } else {
    payeeName = form.otherPayeeName!.trim();
  }

  const words = form.amountInWordsManual
    ? form.amountInWords!.trim()
    : amountInWords(totals.total, { currency: bank.currency });

  /* ── duplicate-payment suspicion (warning, not a block) ───────────── */

  if (!form.duplicateAcknowledged) {
    const since = new Date(paymentDate);
    since.setDate(since.getDate() - DUPLICATE_WINDOW_DAYS);

    const candidates = await prisma.cheque.findMany({
      where: {
        status: { not: "VOID" },
        payeeName,
        amount: new Prisma.Decimal(totals.total.toFixed(2)),
        paymentDate: { gte: since },
      },
      select: {
        id: true,
        chequeNumber: true,
        payeeName: true,
        amount: true,
        paymentDate: true,
        status: true,
      },
      orderBy: { paymentDate: "desc" },
      take: 5,
    });

    const warning = describeDuplicateRisk(candidates);
    if (warning) {
      return { ok: false, error: warning, duplicateWarning: warning };
    }
  }

  /* ── resolve expense accounts up front (read-only work) ───────────── */

  const accountIds = form.lines
    .map((l) => l.accountId)
    .filter((id): id is string => Boolean(id));

  const accounts = accountIds.length
    ? await prisma.account.findMany({
        where: { id: { in: accountIds } },
        select: { id: true, number: true, isActive: true, name: true, subType: true },
      })
    : [];
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  for (const line of form.lines) {
    if (line.source === "EXPENSE" || line.source === "MANUAL") {
      const acc = accountById.get(line.accountId!);
      if (!acc) return { ok: false, error: "A line names an account that no longer exists." };
      if (!acc.isActive) {
        return { ok: false, error: "Account " + acc.number + " is inactive." };
      }
      // The form already hides these, but the rule belongs here too: a
      // direct GL hit on a subledger-controlled account leaves the control
      // account and its subledger disagreeing, and no amount of care in the
      // UI can be relied on to prevent a crafted request.
      if (SUBLEDGER_CONTROLLED.has(acc.subType)) {
        return {
          ok: false,
          error:
            "Account " +
            acc.number +
            " — " +
            acc.name +
            " is controlled by its subledger. Pay a bill through a bill line, " +
            "or choose an expense account.",
        };
      }
      if (acc.number === SYSTEM_ACCOUNTS.ACCRUED_PAYROLL) {
        return {
          ok: false,
          error:
            "Accrued Payroll is settled by selecting a payroll entry, not by " +
            "charging it directly.",
        };
      }
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      /* ── allocate the cheque number under a row lock ──────────────── */

      let chequeNumber: number;
      if (form.chequeNumber !== null) {
        chequeNumber = form.chequeNumber;
      } else {
        // SELECT ... FOR UPDATE serializes two concurrent writers on this
        // chequebook; without it both read the same "next" value.
        const locked = await tx.$queryRaw<{ nextChequeNumber: number }[]>`
          SELECT "nextChequeNumber" FROM bank_accounts
          WHERE id = ${bank.id} FOR UPDATE
        `;
        chequeNumber = locked[0]?.nextChequeNumber ?? 1;
      }

      // Keep the chequebook ahead of whatever number was just used, so a
      // manually typed number does not cause the next auto one to collide.
      await tx.bankAccount.update({
        where: { id: bank.id },
        data: { nextChequeNumber: Math.max(chequeNumber + 1, bank.nextChequeNumber) },
      });

      /* ── create the cheque and its stub ───────────────────────────── */

      const cheque = await tx.cheque.create({
        data: {
          chequeNumber,
          bankAccountId: bank.id,
          payeeType: form.payeeType,
          vendorId: form.payeeType === "VENDOR" ? form.vendorId : null,
          employeeId: form.payeeType === "EMPLOYEE" ? form.employeeId : null,
          otherPayeeName: form.payeeType === "OTHER" ? payeeName : null,
          payeeName,
          paymentDate,
          amount: totals.total,
          amountInWords: words,
          amountInWordsManual: form.amountInWordsManual,
          memo: form.memo,
          templateId: form.templateId,
          status: "DRAFT",
          createdById: user.id,
          lines: {
            create: form.lines.map((l, i) => ({
              lineNo: i + 1,
              source: l.source,
              lineDate: parseFormDate(l.lineDate) ?? paymentDate,
              description: l.description,
              amount: round2(l.amount),
              tax: round2(l.tax),
              total: chequeLineTotal(l),
              billId: l.source === "BILL" ? l.billId : null,
              payrollId: l.source === "PAYROLL" ? l.payrollId : null,
              accountId:
                l.source === "EXPENSE" || l.source === "MANUAL" ? l.accountId : null,
            })),
          },
        },
        select: { id: true, chequeNumber: true },
      });

      if (!options.print) {
        await writeAuditLog({
          tx,
          action: "CREATE",
          entity: "Cheque",
          entityId: cheque.id,
          user,
          summary:
            "Prepared cheque #" +
            cheque.chequeNumber +
            " to " +
            payeeName +
            " for " +
            totals.total.toFixed(2) +
            " (draft, not posted)",
        });
        return { cheque, posted: false, chequeNumber };
      }

      await postChequeInTransaction({
        tx,
        chequeId: cheque.id,
        user,
        bankAccountNumber: bank.account.number,
        payeeName,
        memo: form.memo,
        vendorId: form.payeeType === "VENDOR" ? form.vendorId : null,
      });

      return { cheque, posted: true, chequeNumber };
    });

    revalidatePath("/dashboard/cheques");
    revalidatePath("/dashboard/bills");
    revalidatePath("/dashboard/dashboard");

    return {
      ok: true,
      data: {
        chequeId: result.cheque.id,
        chequeNumber: result.chequeNumber,
        amount: totals.total,
        posted: result.posted,
      },
    };
  } catch (err) {
    return { ok: false, error: describeChequeError(err) };
  }
}

/* ══════════════════════════════════════════════ post an existing draft ═══ */

export async function printCheque(
  chequeId: string,
): Promise<ActionResult<{ chequeNumber: number; amount: number }>> {
  const g = await guard(PERM.BANKING_PRINT_CHEQUE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const existing = await prisma.cheque.findUnique({
    where: { id: chequeId },
    include: {
      bankAccount: { include: { account: { select: { number: true } } } },
    },
  });
  if (!existing) return { ok: false, error: "That cheque no longer exists." };
  if (existing.status === "PRINTED") {
    return { ok: false, error: "That cheque has already been printed and posted." };
  }
  if (existing.status === "VOID") {
    return { ok: false, error: "That cheque is void." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await postChequeInTransaction({
        tx,
        chequeId,
        user,
        bankAccountNumber: existing.bankAccount.account.number,
        payeeName: existing.payeeName,
        memo: existing.memo,
        vendorId: existing.vendorId,
      });
    });

    revalidatePath("/dashboard/cheques");
    revalidatePath("/dashboard/bills");

    return {
      ok: true,
      data: { chequeNumber: existing.chequeNumber, amount: num(existing.amount) },
    };
  } catch (err) {
    return { ok: false, error: describeChequeError(err) };
  }
}

type Tx = Prisma.TransactionClient;

/**
 * The posting itself. Separated so that "save and print" does it in the same
 * transaction as the insert, while "print this draft later" reuses it
 * unchanged — one code path, so the two routes cannot drift apart.
 */
async function postChequeInTransaction(args: {
  tx: Tx;
  chequeId: string;
  user: AuthUser;
  bankAccountNumber: string;
  payeeName: string;
  memo: string | null;
  vendorId: string | null;
}): Promise<void> {
  const { tx, chequeId, user, bankAccountNumber, payeeName, memo, vendorId } = args;

  /* ── single-post guard ───────────────────────────────────────────── */

  const claimed = await tx.cheque.updateMany({
    where: { id: chequeId, status: "DRAFT" },
    data: { status: "PRINTED", printedAt: new Date(), printedById: user.id },
  });
  if (claimed.count !== 1) {
    // Another request got here first. Nothing has been double-posted.
    throw new ChequeBalanceError(
      "That cheque was already posted by another request.",
    );
  }

  const cheque = await tx.cheque.findUniqueOrThrow({
    where: { id: chequeId },
    include: {
      lines: { orderBy: { lineNo: "asc" }, include: { account: true } },
      bankAccount: true,
    },
  });

  const total = num(cheque.amount);

  /* ── settle each source, re-checking balances under a lock ───────── */

  const billLines = cheque.lines.filter((l) => l.source === "BILL" && l.billId);
  const payrollLines = cheque.lines.filter((l) => l.source === "PAYROLL" && l.payrollId);

  if (billLines.length > 0) {
    const billIds = billLines.map((l) => l.billId!);

    // Lock the bills before reading their balances. This is the check that
    // makes concurrent double payment impossible rather than merely unlikely.
    await tx.$queryRaw`SELECT id FROM bills WHERE id = ANY(${billIds}::text[]) FOR UPDATE`;

    const bills = await tx.bill.findMany({
      where: { id: { in: billIds } },
      select: {
        id: true,
        billNo: true,
        vendorId: true,
        status: true,
        total: true,
        amountPaid: true,
        balanceDue: true,
      },
    });
    const billById = new Map(bills.map((b) => [b.id, b]));

    for (const line of billLines) {
      const bill = billById.get(line.billId!);
      if (!bill) throw new ChequeBalanceError("A bill on this cheque no longer exists.");
      if (bill.status === "VOID") {
        throw new ChequeBalanceError("Bill " + bill.billNo + " is void.");
      }
      if (bill.status === "DRAFT") {
        throw new ChequeBalanceError("Bill " + bill.billNo + " is a draft. Post it before paying it.");
      }
      if (vendorId && bill.vendorId !== vendorId) {
        throw new ChequeBalanceError(
          "Bill " + bill.billNo + " belongs to a different vendor than this cheque.",
        );
      }

      const allocation = num(line.total);
      // Half-cent tolerance: the stored decimals are exact, but a UI that
      // rounds for display should not be able to trip this by a hundredth.
      if (allocation > num(bill.balanceDue) + 0.005) {
        throw new ChequeBalanceError(
          "Cannot pay " +
            allocation.toFixed(2) +
            " against bill " +
            bill.billNo +
            " — only " +
            num(bill.balanceDue).toFixed(2) +
            " is still outstanding. It may have been paid since this cheque was prepared.",
        );
      }

      const newPaid = round2(num(bill.amountPaid) + allocation);
      const newBalance = round2(num(bill.total) - newPaid);
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          amountPaid: newPaid,
          balanceDue: newBalance,
          status: newBalance <= 0.005 ? "PAID" : "PARTIALLY_PAID",
        },
      });
    }

    // Vendor balance and a BillPayment document, so the cheque shows up in
    // the vendor's payment history as one event rather than two.
    const vendorTotal = sumMoney(billLines.map((l) => num(l.total)));
    if (vendorId) {
      await tx.vendor.update({
        where: { id: vendorId },
        data: { balance: { decrement: vendorTotal } },
      });

      const paymentNo = await nextDocumentNumber(tx, "BILL_PAYMENT");
      const billPayment = await tx.billPayment.create({
        data: {
          paymentNo,
          vendorId,
          paymentDate: cheque.paymentDate,
          method: "CHECK",
          referenceNo: String(cheque.chequeNumber),
          amount: vendorTotal,
          bankAccountId: cheque.bankAccount.accountId,
          memo: memo,
          createdById: user.id,
          applications: {
            create: billLines.map((l) => ({
              billId: l.billId!,
              amount: num(l.total),
            })),
          },
        },
        select: { id: true },
      });

      await tx.cheque.update({
        where: { id: chequeId },
        data: { billPaymentId: billPayment.id },
      });
    }
  }

  if (payrollLines.length > 0) {
    const payrollIds = payrollLines.map((l) => l.payrollId!);
    await tx.$queryRaw`SELECT id FROM payroll_entries WHERE id = ANY(${payrollIds}::text[]) FOR UPDATE`;

    const entries = await tx.payrollEntry.findMany({
      where: { id: { in: payrollIds } },
      select: {
        id: true,
        reference: true,
        netPay: true,
        amountPaid: true,
        balanceDue: true,
        status: true,
      },
    });
    const entryById = new Map(entries.map((e) => [e.id, e]));

    for (const line of payrollLines) {
      const entry = entryById.get(line.payrollId!);
      if (!entry) {
        throw new ChequeBalanceError("A payroll entry on this cheque no longer exists.");
      }
      const allocation = num(line.total);
      if (allocation > num(entry.balanceDue) + 0.005) {
        throw new ChequeBalanceError(
          "Cannot pay " +
            allocation.toFixed(2) +
            " against payroll " +
            entry.reference +
            " — only " +
            num(entry.balanceDue).toFixed(2) +
            " is still outstanding.",
        );
      }

      const newPaid = round2(num(entry.amountPaid) + allocation);
      const newBalance = round2(num(entry.netPay) - newPaid);
      await tx.payrollEntry.update({
        where: { id: entry.id },
        data: {
          amountPaid: newPaid,
          balanceDue: newBalance,
          status: newBalance <= 0.005 ? "PAID" : "OPEN",
        },
      });
    }
  }

  /* ── the journal entry ───────────────────────────────────────────── */

  const journalLines = buildChequeJournalLines({
    bankAccountNumber,
    vendorId,
    // Only set on a customer refund; it is what puts the A/R debit on that
    // customer's statement rather than nowhere.
    customerId: cheque.customerId,
    memo: "Cheque #" + cheque.chequeNumber + " — " + payeeName,
    lines: cheque.lines.map((l) => ({
      source: l.source,
      amount: num(l.amount),
      tax: num(l.tax),
      accountNumber: l.account?.number ?? null,
      description: l.description,
    })),
  });

  const entry = await postJournalEntry({
    tx,
    source: "CHEQUE",
    entryDate: cheque.paymentDate,
    memo: "Cheque #" + cheque.chequeNumber + " to " + payeeName,
    referenceType: "Cheque",
    referenceId: cheque.id,
    createdById: user.id,
    lines: journalLines,
  });

  await tx.cheque.update({
    where: { id: chequeId },
    data: { journalEntryId: entry.id },
  });

  /*
   * A credit refund is not settled until its cheque is actually printed.
   *
   * Printing is what posts a cheque in this system, so it is also the
   * moment the credit stops sitting on the customer's account. Marking the
   * memo REFUNDED when the draft was raised would claim the customer had
   * been paid while the cheque was still in a drawer — and the void path
   * below puts it back for the same reason.
   */
  const refundLines = cheque.lines.filter(
    (l) => l.source === "CREDIT_REFUND" && l.creditMemoId,
  );
  for (const line of refundLines) {
    await tx.creditMemo.update({
      where: { id: line.creditMemoId! },
      data: { status: "REFUNDED", refundedAt: cheque.paymentDate },
    });
  }

  await writeAuditLog({
          tx,
    action: "PRINT",
    entity: "Cheque",
    entityId: chequeId,
    user,
    summary:
      "Printed cheque #" +
      cheque.chequeNumber +
      " to " +
      payeeName +
      " for " +
      total.toFixed(2) +
      " drawn on " +
      cheque.bankAccount.name +
      " (posted " +
      entry.entryNo +
      ")",
  });
}

/* ═══════════════════════════════════════════════════════════════ void ═══ */

/**
 * Void a printed cheque: reverse the posting, hand the money back to
 * whatever it settled, and burn the number. The cheque row is never deleted
 * and the number is never reissued — a gap in a chequebook is evidence, and
 * reusing a number would make the register unauditable.
 */
export async function voidCheque(
  input: VoidChequeValues,
): Promise<ActionResult<{ chequeNumber: number }>> {
  const g = await guard(PERM.BANKING_VOID_CHEQUE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = voidChequeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const { chequeId, reason } = parsed.data;

  try {
    const chequeNumber = await prisma.$transaction(async (tx) => {
      /*
       * A cheque the bank has already paid cannot be voided.
       *
       * Voiding reverses the posting, which would take the money back out
       * of the ledger — while the bank has genuinely paid it out. The
       * account would be permanently unreconcilable and the shop's cash
       * figure permanently wrong. The right move for a cheque that
       * cleared and should not have is a stop-payment and a deposit when
       * the bank returns it, both of which are real transactions.
       */
      const pending = await tx.cheque.findUnique({
        where: { id: chequeId },
        select: { chequeNumber: true, journalEntryId: true },
      });
      if (pending?.journalEntryId) {
        const cleared = await tx.reconciliationItem.findFirst({
          where: { journalLine: { entryId: pending.journalEntryId } },
          select: {
            clearedDate: true,
            reconciliation: {
              select: { statementDate: true, status: true, bankAccount: { select: { name: true } } },
            },
          },
        });
        if (cleared) {
          throw new ChequeBalanceError(
            "Cheque " +
              pending.chequeNumber +
              " has already cleared " +
              cleared.reconciliation.bankAccount.name +
              " (shown on the statement to " +
              cleared.reconciliation.statementDate.toISOString().slice(0, 10) +
              "). A cheque the bank has paid cannot be voided — the money is " +
              "gone. Request a stop payment, and record a deposit if the bank " +
              "returns it.",
          );
        }
      }

      const claimed = await tx.cheque.updateMany({
        where: { id: chequeId, status: { in: ["DRAFT", "PRINTED"] } },
        data: {
          status: "VOID",
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: reason,
        },
      });
      if (claimed.count !== 1) {
        throw new ChequeBalanceError("That cheque is already void.");
      }

      const cheque = await tx.cheque.findUniqueOrThrow({
        where: { id: chequeId },
        include: {
          lines: { include: { account: true } },
          bankAccount: { include: { account: { select: { number: true } } } },
        },
      });

      // A draft never posted, so there is nothing to reverse.
      if (cheque.journalEntryId) {
        for (const line of cheque.lines) {
          const allocation = num(line.total);

          if (line.source === "BILL" && line.billId) {
            const bill = await tx.bill.findUniqueOrThrow({
              where: { id: line.billId },
              select: { total: true, amountPaid: true },
            });
            const newPaid = round2(Math.max(0, num(bill.amountPaid) - allocation));
            const newBalance = round2(num(bill.total) - newPaid);
            await tx.bill.update({
              where: { id: line.billId },
              data: {
                amountPaid: newPaid,
                balanceDue: newBalance,
                status:
                  newBalance <= 0.005
                    ? "PAID"
                    : newPaid > 0
                      ? "PARTIALLY_PAID"
                      : "OPEN",
              },
            });
          }

          if (line.source === "PAYROLL" && line.payrollId) {
            const entry = await tx.payrollEntry.findUniqueOrThrow({
              where: { id: line.payrollId },
              select: { netPay: true, amountPaid: true },
            });
            const newPaid = round2(Math.max(0, num(entry.amountPaid) - allocation));
            await tx.payrollEntry.update({
              where: { id: line.payrollId },
              data: {
                amountPaid: newPaid,
                balanceDue: round2(num(entry.netPay) - newPaid),
                status: "OPEN",
              },
            });
          }

          /*
           * Voiding a refund cheque puts the credit back on the customer's
           * account. The money never left, so the credit is still owed to
           * them — and if it stayed REFUNDED the customer would be out of
           * pocket with nothing on their statement to show it.
           *
           * Back to APPLIED when some of it had already been applied to
           * invoices, OPEN when none of it had; the amounts themselves were
           * never touched by the refund, only the status.
           */
          if (line.source === "CREDIT_REFUND" && line.creditMemoId) {
            const memo = await tx.creditMemo.findUniqueOrThrow({
              where: { id: line.creditMemoId },
              select: { total: true, amountApplied: true },
            });
            const fullyApplied =
              Math.round(num(memo.amountApplied) * 100) >=
              Math.round(num(memo.total) * 100);
            await tx.creditMemo.update({
              where: { id: line.creditMemoId },
              data: {
                status: fullyApplied ? "APPLIED" : "OPEN",
                refundedAt: null,
              },
            });
          }
        }

        if (cheque.vendorId) {
          const vendorTotal = sumMoney(
            cheque.lines.filter((l) => l.source === "BILL").map((l) => num(l.total)),
          );
          if (vendorTotal > 0) {
            await tx.vendor.update({
              where: { id: cheque.vendorId },
              data: { balance: { increment: vendorTotal } },
            });
          }
        }

        // Remove the BillPayment this cheque created, along with its
        // applications (cascade). Reversing `bill.amountPaid` without this
        // leaves the bill saying it owes money while its payment history
        // still claims it was settled — a subledger that disagrees with
        // itself. The cheque row and the audit entry below keep the history;
        // the payment document was never anything but this cheque.
        if (cheque.billPaymentId) {
          await tx.cheque.update({
            where: { id: chequeId },
            data: { billPaymentId: null },
          });
          await tx.billPayment.delete({ where: { id: cheque.billPaymentId } });
        }

        const original = buildChequeJournalLines({
          bankAccountNumber: cheque.bankAccount.account.number,
          vendorId: cheque.vendorId,
          /*
           * The customer has to come along for the reversal too.
           *
           * Without it the builder refuses to construct a CREDIT_REFUND
           * line at all — correctly, since the reversal credits 1200 and
           * an A/R line with no customer against it is money the control
           * account holds that no statement will ever show. Leaving it out
           * made every refund void roll back silently: the cheque stayed
           * PRINTED and nothing said why.
           */
          customerId: cheque.customerId,
          memo: "Void of cheque #" + cheque.chequeNumber,
          lines: cheque.lines.map((l) => ({
            source: l.source,
            amount: num(l.amount),
            tax: num(l.tax),
            accountNumber: l.account?.number ?? null,
            description: l.description,
          })),
        });

        await postJournalEntry({
          tx,
          source: "CHEQUE_VOID",
          entryDate: new Date(),
          memo: "VOID cheque #" + cheque.chequeNumber + " — " + reason,
          referenceType: "Cheque",
          referenceId: cheque.id,
          createdById: user.id,
          isReversal: true,
          reversesId: cheque.journalEntryId,
          lines: reverseJournalLines(original),
        });
      }

      await writeAuditLog({
          tx,
        action: "VOID",
        entity: "Cheque",
        entityId: chequeId,
        user,
        // Belongs in the compliance register alongside price overrides and
        // denials: a void reverses money that had already left the books,
        // and "which cheques were cancelled, by whom, why" is a question
        // an auditor asks directly.
        isSensitive: true,
        summary:
          "Voided cheque #" +
          cheque.chequeNumber +
          " to " +
          cheque.payeeName +
          " for " +
          num(cheque.amount).toFixed(2) +
          " — " +
          reason,
      });

      return cheque.chequeNumber;
    });

    revalidatePath("/dashboard/cheques");
    revalidatePath("/dashboard/bills");

    return { ok: true, data: { chequeNumber } };
  } catch (err) {
    return { ok: false, error: describeChequeError(err) };
  }
}

/* ═══════════════════════════════════════════════════ delete a draft ═══ */

export async function deleteChequeDraft(
  chequeId: string,
): Promise<ActionResult<{ ok: true }>> {
  const g = await guard(PERM.BANKING_WRITE_CHEQUE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const cheque = await prisma.cheque.findUnique({
    where: { id: chequeId },
    select: { status: true, chequeNumber: true, payeeName: true },
  });
  if (!cheque) return { ok: false, error: "That cheque no longer exists." };
  if (cheque.status !== "DRAFT") {
    return {
      ok: false,
      error: "Only a draft can be deleted. Void the cheque instead.",
    };
  }

  await prisma.$transaction(async (tx) => {
    await tx.cheque.delete({ where: { id: chequeId } });
    await writeAuditLog({
          tx,
      action: "DELETE",
      entity: "Cheque",
      entityId: chequeId,
      user,
      summary:
        "Deleted draft cheque #" + cheque.chequeNumber + " to " + cheque.payeeName,
    });
  });

  revalidatePath("/dashboard/cheques");
  return { ok: true, data: { ok: true } };
}

/* ═════════════════════════════════════════════════════════ messages ═══ */

function describeChequeError(err: unknown): string {
  if (err instanceof ChequeBalanceError) return err.message;

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const target = String(err.meta?.target ?? "");
      if (target.includes("chequeNumber")) {
        return (
          "That cheque number has already been used on this account. " +
          "Clear the number to take the next one from the chequebook."
        );
      }
      return "That record already exists.";
    }
  }

  if (err instanceof Error && err.message) return err.message;
  return "The cheque could not be saved. Nothing was posted.";
}

/* ═══════════════════════════════════════ cheque stock & alignment ═══ */

/**
 * Edit a cheque stock layout, including its print alignment.
 *
 * Offsets move where the block lands on the sheet and nothing else — they
 * can never change an amount, a payee or a posting. That is why this is
 * gated on `banking.manage_templates` (the person at the printer) rather
 * than on company settings, and why it is still audit-logged: a cheque that
 * printed misaligned and had to be voided is a question someone will ask
 * later, and "who moved the alignment, when" is the answer.
 *
 * Editing a template does NOT reprint or repost anything. Cheques already
 * printed keep their own record; the new offsets apply to the next print.
 */
export async function updateChequeTemplate(
  input: ChequeTemplateValues,
): Promise<ActionResult<{ id: string; name: string }>> {
  const g = await guard(PERM.BANKING_MANAGE_TEMPLATES);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = chequeTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  const existing = await prisma.chequeTemplate.findUnique({
    where: { id: form.id },
  });
  if (!existing) return { ok: false, error: "That cheque stock no longer exists." };

  // Deactivating the only usable stock would leave the cheque writer with
  // nothing to print on, so refuse it rather than discover it at the till.
  if (!form.isActive && existing.isActive) {
    const otherActive = await prisma.chequeTemplate.count({
      where: { isActive: true, id: { not: form.id } },
    });
    if (otherActive === 0) {
      return {
        ok: false,
        error: "This is the only active cheque stock. Add another before retiring it.",
      };
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Exactly one default. Clearing the others first keeps that true even
      // if two people save different rows at the same moment.
      if (form.isDefault) {
        await tx.chequeTemplate.updateMany({
          where: { id: { not: form.id } },
          data: { isDefault: false },
        });
      }

      await tx.chequeTemplate.update({
        where: { id: form.id },
        data: {
          name: form.name,
          layout: form.layout,
          position: form.position,
          offsetXmm: form.offsetXmm,
          offsetYmm: form.offsetYmm,
          isDefault: form.isDefault,
          isActive: form.isActive,
        },
      });

      const before = {
        name: existing.name,
        layout: existing.layout,
        position: existing.position,
        offsetXmm: num(existing.offsetXmm),
        offsetYmm: num(existing.offsetYmm),
        isDefault: existing.isDefault,
        isActive: existing.isActive,
      };
      const after = {
        name: form.name,
        layout: form.layout,
        position: form.position,
        offsetXmm: form.offsetXmm,
        offsetYmm: form.offsetYmm,
        isDefault: form.isDefault,
        isActive: form.isActive,
      };
      const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
        (k) => before[k] !== after[k],
      );

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "ChequeTemplate",
        entityId: form.id,
        user,
        summary:
          changed.length === 0
            ? "Saved cheque stock " + form.name + " with no changes"
            : "Changed cheque stock " +
              form.name +
              ": " +
              changed
                .map((k) => k + " " + String(before[k]) + " -> " + String(after[k]))
                .join(", "),
        changes: { before, after } as Prisma.InputJsonValue,
      });
    });

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/cheques/new");

    return { ok: true, data: { id: form.id, name: form.name } };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return { ok: false, error: "Another cheque stock already has that name." };
    }
    return { ok: false, error: describeChequeError(err) };
  }
}
