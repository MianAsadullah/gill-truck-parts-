"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num } from "@/lib/money";
import {
  createRefusals,
  editRefusals,
  deactivationRefusals,
  deletionRefusals,
  engineRoleOf,
  SINGLETON_SUBTYPES,
  type AccountFacts,
  type AccountShape,
} from "@/lib/coa-rules";
import type { ActionResult } from "@/lib/validation/invoice";
import {
  createAccountSchema,
  updateAccountSchema,
  setAccountActiveSchema,
  deleteAccountSchema,
  type CreateAccountValues,
  type UpdateAccountValues,
  type SetAccountActiveValues,
  type DeleteAccountValues,
} from "@/lib/validation/accounts";
import type { Prisma } from "@prisma/client";

/**
 * Maintaining the chart of accounts.
 *
 * `accounting.edit_coa` was granted to the accountant and the admin from
 * the start and read by nothing. The chart was fixed at whatever the seed
 * created, which among other things meant there was no depreciation
 * account — so the commonest journal entry in any set of books had nowhere
 * to post.
 *
 * The rules are in `src/lib/coa-rules.ts` and the reasoning is there. The
 * short version is that this screen looks administrative and is not: the
 * posting engine addresses accounts by literal NUMBER, the general journal
 * decides what may be hand-posted from the subType, and normal balance
 * side comes from the type. Each of those is a way to break the books from
 * what looks like a list of names.
 *
 * Everything here is audited. The chart is the shape of the ledger, and a
 * change to it is not the same kind of event as editing a customer record.
 */

class AccountError extends Error {}

async function guard(): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(PERM.ACCOUNTING_EDIT_COA) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to change the chart of accounts." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof AccountError) return { ok: false, error: err.message };
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

function touch() {
  revalidatePath("/dashboard/accounting/accounts");
  revalidatePath("/dashboard/accounting/trial-balance");
  revalidatePath("/dashboard/accounting/general-ledger");
  revalidatePath("/dashboard/accounting/journal/new");
}

/**
 * Everything elsewhere in the database that names an account and would
 * fail to post without it.
 *
 * Gathered in one place because the list is long and getting it wrong is
 * silent: a missed relation means an account can be deactivated while a
 * product still points at it as its income account, and the next invoice
 * for that part fails at posting time with an error about an inactive GL
 * account that nobody will connect to this screen.
 */
async function factsFor(
  tx: Prisma.TransactionClient,
  id: string,
  balance: number,
): Promise<AccountFacts> {
  const [
    journalLineCount,
    billLines,
    chequeLines,
    vendorCreditLines,
    documentTaxLines,
    itemIncome,
    itemCogs,
    itemInventory,
    bankAccounts,
    deposits,
    taxComponents,
    childCount,
  ] = await Promise.all([
    tx.journalLine.count({ where: { accountId: id } }),
    tx.billLine.count({ where: { accountId: id } }),
    tx.chequeLine.count({ where: { accountId: id } }),
    tx.vendorCreditLine.count({ where: { accountId: id } }),
    tx.documentTaxLine.count({ where: { accountId: id } }),
    tx.product.count({ where: { incomeAccountId: id } }),
    tx.product.count({ where: { cogsAccountId: id } }),
    tx.product.count({ where: { inventoryAccountId: id } }),
    tx.bankAccount.count({ where: { accountId: id } }),
    tx.deposit.count({ where: { accountId: id } }),
    tx.taxComponent.count({ where: { accountId: id } }),
    tx.account.count({ where: { parentId: id } }),
  ]);

  return {
    journalLineCount,
    balance,
    childCount,
    references: [
      { label: "bill line(s)", count: billLines },
      { label: "cheque line(s)", count: chequeLines },
      { label: "supplier-credit line(s)", count: vendorCreditLines },
      { label: "tax line(s) on documents", count: documentTaxLines },
      { label: "item(s) use it as their income account", count: itemIncome },
      { label: "item(s) use it as their COGS account", count: itemCogs },
      { label: "item(s) use it as their inventory account", count: itemInventory },
      { label: "chequebook(s) post to it", count: bankAccounts },
      { label: "deposit(s) were banked into it", count: deposits },
      { label: "tax component(s) collect into it", count: taxComponents },
    ].filter((r) => r.count > 0),
  };
}

const shapeOf = (a: {
  number: string;
  name: string;
  type: AccountShape["type"];
  subType: AccountShape["subType"];
  isSystem: boolean;
}): AccountShape => ({
  number: a.number,
  name: a.name,
  type: a.type,
  subType: a.subType,
  isSystem: a.isSystem,
});

/* ── creating ──────────────────────────────────────────────────────── */

export async function createAccount(
  input: CreateAccountValues,
): Promise<ActionResult<{ id: string; number: string; name: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = createAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      // Is the singleton role already taken? Only asked for the subTypes
      // where more than one genuinely cannot work.
      const existingSingleton = SINGLETON_SUBTYPES.has(form.subType)
        ? await tx.account.findFirst({
            where: { subType: form.subType },
            select: { number: true, name: true },
          })
        : null;

      const problems = createRefusals(form, existingSingleton);
      if (problems.length > 0) throw new AccountError(problems.join(" "));

      const clash = await tx.account.findUnique({
        where: { number: form.number },
        select: { number: true, name: true },
      });
      if (clash) {
        throw new AccountError(
          "Account " + clash.number + " already exists — " + clash.name + ".",
        );
      }

      if (form.parentId) {
        const parent = await tx.account.findUnique({
          where: { id: form.parentId },
          select: { id: true, number: true, type: true },
        });
        if (!parent) throw new AccountError("That parent account no longer exists.");
        if (parent.type !== form.type) {
          throw new AccountError(
            "A subaccount must be the same type as its parent. " +
              parent.number +
              " is " +
              parent.type.toLowerCase().replace(/_/g, " ") +
              ".",
          );
        }
      }

      const created = await tx.account.create({
        data: {
          number: form.number,
          name: form.name,
          type: form.type,
          subType: form.subType,
          description: form.description,
          parentId: form.parentId,
          // Never set from a form. isSystem means the posting engine
          // depends on this account, which is a code fact, not a choice.
          isSystem: false,
        },
        select: { id: true, number: true, name: true },
      });

      await writeAuditLog({
        tx,
        user,
        action: "CREATE",
        entity: "Account",
        entityId: created.id,
        summary:
          "Added account " +
          created.number +
          " " +
          created.name +
          " (" +
          form.type +
          " / " +
          form.subType +
          ")",
      });

      return created;
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── editing ───────────────────────────────────────────────────────── */

export async function updateAccount(
  input: UpdateAccountValues,
): Promise<ActionResult<{ number: string; name: string; changed: string[] }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = updateAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const current = await tx.account.findUnique({
        where: { id: form.id },
        select: {
          id: true,
          number: true,
          name: true,
          type: true,
          subType: true,
          isSystem: true,
          description: true,
          balance: true,
        },
      });
      if (!current) throw new AccountError("That account no longer exists.");

      const facts = await factsFor(tx, current.id, num(current.balance));

      const refusals = editRefusals(
        shapeOf(current),
        { number: form.number, type: form.type, subType: form.subType },
        facts,
      );
      const messages = [refusals.number, refusals.type, refusals.subType].filter(
        (m): m is string => Boolean(m),
      );
      if (messages.length > 0) throw new AccountError(messages.join(" "));

      // Shape rules that do not depend on history still apply to the
      // result: a renumbered account must land in its type's block, and a
      // re-typed one must keep a coherent subType.
      const problems = createRefusals(
        { number: form.number, name: form.name, type: form.type, subType: form.subType },
        SINGLETON_SUBTYPES.has(form.subType) && form.subType !== current.subType
          ? await tx.account.findFirst({
              where: { subType: form.subType, id: { not: current.id } },
              select: { number: true, name: true },
            })
          : null,
      ).filter(
        // The reserved-number complaint does not apply to an account
        // keeping its own number.
        (m) => !(form.number === current.number && m.includes("is reserved")),
      );
      if (problems.length > 0) throw new AccountError(problems.join(" "));

      if (form.number !== current.number) {
        const clash = await tx.account.findUnique({
          where: { number: form.number },
          select: { number: true, name: true },
        });
        if (clash) {
          throw new AccountError(
            "Account " + clash.number + " already exists — " + clash.name + ".",
          );
        }
      }

      const changed: string[] = [];
      if (form.number !== current.number) changed.push("number " + current.number + " → " + form.number);
      if (form.name !== current.name) changed.push("name " + current.name + " → " + form.name);
      if (form.type !== current.type) changed.push("type " + current.type + " → " + form.type);
      if (form.subType !== current.subType) changed.push("subType " + current.subType + " → " + form.subType);
      if ((form.description ?? null) !== (current.description ?? null)) changed.push("description");

      if (changed.length === 0) {
        throw new AccountError("Nothing was changed.");
      }

      await tx.account.update({
        where: { id: current.id },
        data: {
          number: form.number,
          name: form.name,
          type: form.type,
          subType: form.subType,
          description: form.description,
        },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "Account",
        entityId: current.id,
        summary: "Changed account " + current.number + ": " + changed.join("; "),
        changes: {
          before: {
            number: current.number,
            name: current.name,
            type: current.type,
            subType: current.subType,
          },
          after: {
            number: form.number,
            name: form.name,
            type: form.type,
            subType: form.subType,
          },
        },
      });

      return { number: form.number, name: form.name, changed };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── deactivating and reactivating ─────────────────────────────────── */

export async function setAccountActive(
  input: SetAccountActiveValues,
): Promise<ActionResult<{ number: string; isActive: boolean }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = setAccountActiveSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please correct the form." };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const current = await tx.account.findUnique({
        where: { id: form.id },
        select: {
          id: true,
          number: true,
          name: true,
          type: true,
          subType: true,
          isSystem: true,
          isActive: true,
          balance: true,
        },
      });
      if (!current) throw new AccountError("That account no longer exists.");
      if (current.isActive === form.isActive) {
        throw new AccountError(
          "Account " + current.number + " is already " + (form.isActive ? "active" : "inactive") + ".",
        );
      }

      /*
       * Reactivating needs no checks beyond existence — it only ever makes
       * more posting possible, never less. Deactivating is the one that
       * can strand a balance or break a document that still names the
       * account, so the refusals apply in that direction only.
       */
      if (!form.isActive) {
        const facts = await factsFor(tx, current.id, num(current.balance));
        const refusals = deactivationRefusals(shapeOf(current), facts);
        if (refusals.length > 0) throw new AccountError(refusals.join(" "));
      }

      await tx.account.update({
        where: { id: current.id },
        data: { isActive: form.isActive },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "Account",
        entityId: current.id,
        summary:
          (form.isActive ? "Reactivated" : "Deactivated") +
          " account " +
          current.number +
          " " +
          current.name,
        // Deactivating an account changes what the rest of the system can
        // post to, which is worth a reviewer's attention.
        isSensitive: !form.isActive,
      });

      return { number: current.number, isActive: form.isActive };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── deleting, only ever a typo ────────────────────────────────────── */

/**
 * Delete an account that has never been used.
 *
 * Anything with a single posting against it is deactivated instead: the
 * ledger is append-only and deleting the account would leave journal lines
 * pointing at nothing. This exists for the account someone created with a
 * typo and noticed a minute later, which is otherwise clutter forever.
 */
export async function deleteAccount(
  input: DeleteAccountValues,
): Promise<ActionResult<{ number: string; name: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = deleteAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const current = await tx.account.findUnique({
        where: { id: form.id },
        select: {
          id: true,
          number: true,
          name: true,
          type: true,
          subType: true,
          isSystem: true,
          balance: true,
        },
      });
      if (!current) throw new AccountError("That account no longer exists.");

      if (form.confirmNumber !== current.number) {
        throw new AccountError(
          "Type " + current.number + " to confirm which account is being deleted.",
        );
      }

      const facts = await factsFor(tx, current.id, num(current.balance));
      const refusals = deletionRefusals(shapeOf(current), facts);
      if (refusals.length > 0) throw new AccountError(refusals.join(" "));

      /*
       * Audited BEFORE the delete, inside the same transaction. Written
       * after, the row would name an entityId that no longer resolves; if
       * the delete then failed, the log would claim something that did not
       * happen. This way either both land or neither does.
       */
      await writeAuditLog({
        tx,
        user,
        action: "DELETE",
        entity: "Account",
        entityId: current.id,
        summary:
          "Deleted unused account " +
          current.number +
          " " +
          current.name +
          " (never posted to)",
        isSensitive: true,
      });

      await tx.account.delete({ where: { id: current.id } });

      return { number: current.number, name: current.name };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/** The engine role a number plays, for the screen to label it. */
export async function engineRole(number: string): Promise<string | null> {
  return engineRoleOf(number);
}
