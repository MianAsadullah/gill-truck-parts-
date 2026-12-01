"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  requirePermission,
  getCurrentUser,
  hashPassword,
  hashOverrideCode,
  AuthError,
  type AuthUser,
} from "@/lib/auth";
import { PERM, PermissionError, ROLE_PERMISSIONS } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num } from "@/lib/money";
import type { ActionResult } from "@/lib/validation/invoice";
import {
  companySettingsSchema,
  createUserSchema,
  updateUserSchema,
  resetCredentialsSchema,
  termsSchema,
  taxCodeSchema,
  taxComponentSchema,
  type TaxComponentValues,
  type CompanySettingsValues,
  type CreateUserValues,
  type UpdateUserValues,
  type ResetCredentialsValues,
  type TermsValues,
  type TaxCodeValues,
} from "@/lib/validation/admin";

/**
 * Preferences (ADM).
 *
 * Everything here is configuration rather than a transaction, so nothing
 * posts to the ledger. Two things still make it the most dangerous screen
 * in the application, and both are guarded explicitly:
 *
 *   LOCKOUT     an administrator can demote or deactivate the last
 *               administrator and leave nobody able to put it right
 *   SILENT      changing a tax rate or the price-override switch alters
 *   REACH       how every future document behaves, with no document of
 *               its own to point at afterwards
 *
 * So the last-admin checks below are not defensive padding, and every
 * change here is audit-logged with its before and after.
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

class AdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminError";
  }
}

function describeError(err: unknown): string {
  if (err instanceof AdminError) return err.message;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const target = String(err.meta?.target ?? "");
    if (target.includes("email")) return "That sign-in name is already taken.";
    if (target.includes("employeeCode")) return "Those initials are already in use.";
    if (target.includes("code")) return "That code is already in use.";
    if (target.includes("name")) return "That name is already in use.";
    return "That record already exists.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "The change could not be saved.";
}

/* ═══════════════════════════════════════════════ company settings ═══ */

export async function updateCompanySettings(
  input: CompanySettingsValues,
): Promise<ActionResult<{ legalName: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = companySettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.companySettings.findUnique({ where: { id: "default" } });

      await tx.companySettings.upsert({
        where: { id: "default" },
        update: { ...form },
        create: { id: "default", ...form },
      });

      const overrideSwitched =
        before !== null && before.allowPriceOverride !== form.allowPriceOverride;

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "CompanySettings",
        entityId: "default",
        user,
        // Turning the override switch off changes what every counter
        // terminal is allowed to do, with no document of its own to point
        // at later. That belongs in the compliance register.
        isSensitive: overrideSwitched,
        summary:
          "Updated company settings" +
          (before && before.legalName !== form.legalName
            ? ": renamed " + before.legalName + " to " + form.legalName
            : "") +
          (overrideSwitched
            ? " — below-minimum pricing " +
              (form.allowPriceOverride
                ? "ENABLED (managers may approve again)"
                : "DISABLED company-wide (no override can authorise it)")
            : ""),
        changes: before
          ? ({
              before: {
                legalName: before.legalName,
                allowPriceOverride: before.allowPriceOverride,
                defaultTaxCodeId: before.defaultTaxCodeId,
                fiscalYearStartMonth: before.fiscalYearStartMonth,
              },
              after: {
                legalName: form.legalName,
                allowPriceOverride: form.allowPriceOverride,
                defaultTaxCodeId: form.defaultTaxCodeId,
                fiscalYearStartMonth: form.fiscalYearStartMonth,
              },
            } as Prisma.InputJsonValue)
          : null,
      });
    });

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard");
    return { ok: true, data: { legalName: form.legalName } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════════════════════════ users ═══ */

/**
 * How many active administrators there would be if `excluding` stopped
 * being one. Used to refuse the change that locks everybody out.
 */
async function adminsRemaining(
  tx: Prisma.TransactionClient,
  excludingUserId: string,
): Promise<number> {
  const adminRole = await tx.role.findFirst({ where: { code: "ADMIN" } });
  if (!adminRole) return 0;
  return tx.user.count({
    where: { roleId: adminRole.id, isActive: true, id: { not: excludingUserId } },
  });
}

export async function createUser(
  input: CreateUserValues,
): Promise<ActionResult<{ userId: string; employeeCode: string }>> {
  const g = await guard(PERM.ADMIN_MANAGE_USERS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = createUserSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  // An override code only means anything for a role that can approve one.
  const roleCanApprove = ROLE_PERMISSIONS[form.roleCode]?.includes(
    PERM.PRICING_APPROVE_OVERRIDE,
  );
  if (form.overrideCode && !roleCanApprove) {
    return {
      ok: false,
      error:
        "A " +
        form.roleCode +
        " cannot approve below-minimum pricing, so an override code would do nothing.",
      fieldErrors: { overrideCode: "Not usable by this role." },
    };
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const role = await tx.role.findFirst({ where: { code: form.roleCode } });
      if (!role) throw new AdminError("That role does not exist.");

      const newUser = await tx.user.create({
        data: {
          employeeCode: form.employeeCode.toUpperCase(),
          email: form.email.toLowerCase(),
          fullName: form.fullName,
          passwordHash: await hashPassword(form.password),
          overrideCodeHash: form.overrideCode
            ? await hashOverrideCode(form.overrideCode)
            : null,
          roleId: role.id,
          isActive: true,
        },
        select: { id: true, employeeCode: true, fullName: true },
      });

      await writeAuditLog({
        tx,
        action: "CREATE",
        entity: "User",
        entityId: newUser.id,
        user,
        isSensitive: true,
        summary:
          "Created user " +
          newUser.fullName +
          " (" +
          newUser.employeeCode +
          ") as " +
          form.roleCode +
          (form.overrideCode ? " with an override code" : ""),
      });

      return newUser;
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: { userId: created.id, employeeCode: created.employeeCode } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

export async function updateUser(
  input: UpdateUserValues,
): Promise<ActionResult<{ fullName: string }>> {
  const g = await guard(PERM.ADMIN_MANAGE_USERS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = updateUserSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({
        where: { id: form.userId },
        include: { role: true },
      });
      const role = await tx.role.findFirst({ where: { code: form.roleCode } });
      if (!role) throw new AdminError("That role does not exist.");

      const losingAdmin =
        before.role.code === "ADMIN" &&
        (form.roleCode !== "ADMIN" || !form.isActive);

      if (losingAdmin) {
        const left = await adminsRemaining(tx, before.id);
        if (left === 0) {
          throw new AdminError(
            "This is the last active administrator. Promote someone else " +
              "first, or there will be nobody left who can undo it.",
          );
        }
      }

      // Deactivating yourself works, but signing yourself out of the only
      // account you have is worth refusing rather than explaining later.
      if (!form.isActive && before.id === user.id) {
        throw new AdminError("You cannot deactivate the account you are signed in with.");
      }

      await tx.user.update({
        where: { id: form.userId },
        data: {
          fullName: form.fullName,
          employeeCode: form.employeeCode.toUpperCase(),
          roleId: role.id,
          isActive: form.isActive,
        },
      });

      // A deactivated user's sessions must end now, not when they expire.
      if (!form.isActive && before.isActive) {
        await tx.session.deleteMany({ where: { userId: form.userId } });
      }

      const changes: string[] = [];
      if (before.fullName !== form.fullName) changes.push("name");
      if (before.employeeCode !== form.employeeCode.toUpperCase()) changes.push("initials");
      if (before.role.code !== form.roleCode) {
        changes.push("role " + before.role.code + " -> " + form.roleCode);
      }
      if (before.isActive !== form.isActive) {
        changes.push(form.isActive ? "reactivated" : "DEACTIVATED, sessions ended");
      }

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "User",
        entityId: form.userId,
        user,
        isSensitive: before.role.code !== form.roleCode || before.isActive !== form.isActive,
        summary:
          "Updated user " +
          form.fullName +
          " (" +
          form.employeeCode.toUpperCase() +
          ")" +
          (changes.length ? ": " + changes.join(", ") : " with no changes"),
      });

      return { fullName: form.fullName };
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/**
 * Set a password and/or an override code.
 *
 * Both are hashed with bcrypt and neither is ever read back — the form
 * shows whether a code exists, never what it is.
 */
export async function resetCredentials(
  input: ResetCredentialsValues,
): Promise<ActionResult<{ fullName: string; changed: string[] }>> {
  const g = await guard(PERM.ADMIN_MANAGE_USERS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = resetCredentialsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUniqueOrThrow({
        where: { id: form.userId },
        include: { role: true },
      });

      const data: Prisma.UserUpdateInput = {};
      const changed: string[] = [];

      if (form.password !== "") {
        data.passwordHash = await hashPassword(form.password);
        changed.push("password");
      }
      if (form.overrideCode === "clear") {
        data.overrideCodeHash = null;
        changed.push("override code removed");
      } else if (form.overrideCode !== "") {
        const canApprove = ROLE_PERMISSIONS[
          target.role.code as keyof typeof ROLE_PERMISSIONS
        ]?.includes(PERM.PRICING_APPROVE_OVERRIDE);
        if (!canApprove) {
          throw new AdminError(
            "A " + target.role.code + " cannot approve below-minimum pricing, " +
              "so an override code would do nothing.",
          );
        }
        data.overrideCodeHash = await hashOverrideCode(form.overrideCode);
        changed.push("override code");
      }

      await tx.user.update({ where: { id: form.userId }, data });

      // A new password ends every existing session: if the reset is
      // because the old one leaked, leaving those alive defeats it.
      if (form.password !== "") {
        await tx.session.deleteMany({ where: { userId: form.userId } });
      }

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "User",
        entityId: form.userId,
        user,
        isSensitive: true,
        summary:
          "Reset credentials for " +
          target.fullName +
          " (" +
          target.employeeCode +
          "): " +
          changed.join(", ") +
          (form.password !== "" ? " — their sessions were ended" : ""),
      });

      return { fullName: target.fullName, changed };
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════════════ terms & tax codes ═══ */

export async function saveTerms(
  input: TermsValues,
): Promise<ActionResult<{ name: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = termsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const before = form.id
        ? await tx.terms.findUnique({ where: { id: form.id } })
        : null;

      if (form.id) {
        await tx.terms.update({
          where: { id: form.id },
          data: {
            name: form.name,
            netDays: form.netDays,
            discountPct: form.discountPct,
            discountDays: form.discountDays,
            isActive: form.isActive,
          },
        });
      } else {
        await tx.terms.create({
          data: {
            name: form.name,
            netDays: form.netDays,
            discountPct: form.discountPct,
            discountDays: form.discountDays,
            isActive: form.isActive,
          },
        });
      }

      await writeAuditLog({
        tx,
        action: before ? "UPDATE" : "CREATE",
        entity: "Terms",
        entityId: form.id,
        user,
        summary:
          (before ? "Updated" : "Created") +
          " terms " + form.name +
          " — net " + form.netDays +
          (form.discountPct > 0
            ? ", " + (form.discountPct * 100).toFixed(2) + "% in " + form.discountDays + " days"
            : ", no discount") +
          (before && num(before.discountPct) !== form.discountPct
            ? " (was " + (num(before.discountPct) * 100).toFixed(2) + "%)"
            : ""),
      });
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: { name: form.name } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

export async function saveTaxCode(
  input: TaxCodeValues,
): Promise<ActionResult<{ code: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = taxCodeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const before = form.id
        ? await tx.taxCode.findUnique({ where: { id: form.id } })
        : null;

      // Changing a rate does NOT touch documents already issued: their
      // rate is snapshotted on the invoice. Saying so in the log saves
      // somebody asking in six months.
      const rateMoved = before !== null && num(before.rate) !== form.rate;

      if (form.id) {
        await tx.taxCode.update({
          where: { id: form.id },
          data: {
            code: form.code.toUpperCase(),
            name: form.name,
            rate: form.rate,
            isActive: form.isActive,
          },
        });
      } else {
        await tx.taxCode.create({
          data: {
            code: form.code.toUpperCase(),
            name: form.name,
            rate: form.rate,
            isActive: form.isActive,
          },
        });
      }

      await writeAuditLog({
        tx,
        action: before ? "UPDATE" : "CREATE",
        entity: "TaxCode",
        entityId: form.id,
        user,
        isSensitive: rateMoved,
        summary:
          (before ? "Updated" : "Created") +
          " tax code " + form.code.toUpperCase() + " (" + form.name + ")" +
          " at " + (form.rate * 100).toFixed(3) + "%" +
          (rateMoved
            ? " — was " + (num(before!.rate) * 100).toFixed(3) +
              "%; invoices already issued keep their own rate"
            : ""),
      });
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: { code: form.code.toUpperCase() } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════ tax jurisdictions ═══ */

/**
 * Add or edit one authority's slice of a tax code.
 *
 * The components must sum to the code's own rate, and that is enforced
 * here rather than left as advice: a code whose parts do not add up
 * splits every invoice across authorities in the wrong proportions, and
 * nothing downstream would notice until a return was filed.
 */
export async function saveTaxComponent(
  input: TaxComponentValues,
): Promise<ActionResult<{ name: string; summedRate: number }>> {
  const g = await guard(PERM.ADMIN_SETTINGS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = taxComponentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const code = await tx.taxCode.findUniqueOrThrow({
        where: { id: form.taxCodeId },
        include: { components: true },
      });

      // What the components will sum to once this change lands.
      const others = code.components.filter((c) => c.id !== form.id && c.isActive);
      const summed =
        others.reduce((s, c) => s + num(c.rate), 0) + (form.isActive ? form.rate : 0);

      if (Math.abs(summed - num(code.rate)) > 1e-6) {
        throw new AdminError(
          "The jurisdictions would sum to " +
            (summed * 100).toFixed(3) +
            "% but " +
            code.code +
            " charges " +
            (num(code.rate) * 100).toFixed(3) +
            "%. Adjust the code's own rate or the other slices first — a " +
            "code whose parts do not add up splits every invoice wrongly.",
        );
      }

      if (form.id) {
        await tx.taxComponent.update({
          where: { id: form.id },
          data: {
            name: form.name,
            authority: form.authority,
            rate: form.rate,
            accountId: form.accountId,
            sortOrder: form.sortOrder,
            isActive: form.isActive,
          },
        });
      } else {
        await tx.taxComponent.create({
          data: {
            taxCodeId: form.taxCodeId,
            name: form.name,
            authority: form.authority,
            rate: form.rate,
            accountId: form.accountId,
            sortOrder: form.sortOrder,
            isActive: form.isActive,
          },
        });
      }

      await writeAuditLog({
        tx,
        action: form.id ? "UPDATE" : "CREATE",
        entity: "TaxComponent",
        entityId: form.id,
        user,
        isSensitive: true,
        summary:
          (form.id ? "Updated" : "Added") +
          " tax jurisdiction " + form.name + " (" + form.authority + ") on " +
          code.code + " at " + (form.rate * 100).toFixed(3) + "%" +
          " — documents already issued keep their own split",
      });

      return { name: form.name, summedRate: summed };
    });

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/reports/sales-tax");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

export async function deleteTaxComponent(
  id: string,
): Promise<ActionResult<{ name: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const comp = await tx.taxComponent.findUniqueOrThrow({
        where: { id },
        include: { taxCode: { include: { components: true } } },
      });

      // Removing a slice leaves the rest short of the code's rate. Rather
      // than let that through, require the code's own rate to be fixed —
      // or the last slice removed, which returns the code to a flat rate.
      const remaining = comp.taxCode.components.filter(
        (c) => c.id !== id && c.isActive,
      );
      const summed = remaining.reduce((s, c) => s + num(c.rate), 0);
      if (remaining.length > 0 && Math.abs(summed - num(comp.taxCode.rate)) > 1e-6) {
        throw new AdminError(
          "Removing " + comp.name + " would leave the jurisdictions summing to " +
            (summed * 100).toFixed(3) + "% against a code rate of " +
            (num(comp.taxCode.rate) * 100).toFixed(3) +
            "%. Remove them all to go back to a flat rate, or adjust the others first.",
        );
      }

      await tx.taxComponent.delete({ where: { id } });

      await writeAuditLog({
        tx,
        action: "DELETE",
        entity: "TaxComponent",
        entityId: id,
        user,
        isSensitive: true,
        summary:
          "Removed tax jurisdiction " + comp.name + " (" + comp.authority + ") from " +
          comp.taxCode.code +
          (remaining.length === 0 ? " — the code is a flat rate again" : ""),
      });

      return { name: comp.name };
    });

    revalidatePath("/dashboard/settings");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}
