import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM, PERMISSION_CATALOG, ROLE_LABELS, type RoleCodeName } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatPercent, num } from "@/lib/money";
import { QbWindow, QbBanner, QbFieldset } from "@/components/qb/Ui";
import { ChequeTemplateSettings } from "@/components/banking/ChequeTemplateSettings";
import { CompanySettingsForm } from "@/components/admin/CompanySettingsForm";
import { UsersPanel } from "@/components/admin/UsersPanel";
import { TermsAndTaxPanel } from "@/components/admin/TermsAndTaxPanel";
import { ROLE_PERMISSIONS } from "@/lib/permissions";

/** Roles that can actually use an override code, so the form can say so. */
const ROLES_THAT_APPROVE = (
  Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]
).filter((r) => ROLE_PERMISSIONS[r].includes(PERM.PRICING_APPROVE_OVERRIDE));
import { IconSettings } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Preferences" };

/**
 * Preferences (SEC).
 *
 * Read-only in this build. It is still worth having, because the permission
 * matrix is the thing people most often need to see and most often guess
 * wrong about — "can the counter see cost?" is answered here definitively
 * rather than by reading code.
 */
export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Two doors into this page. Company details, users and the permission
  // matrix need admin.settings; cheque stock needs only
  // banking.manage_templates, because calibrating a printer is not an
  // administrative act. Each section is gated on its own permission below,
  // so an accountant sees the alignment controls and nothing else.
  const canAdmin = user.permissions.includes(PERM.ADMIN_SETTINGS);
  const canManageStock = user.permissions.includes(PERM.BANKING_MANAGE_TEMPLATES);
  const canManageUsers = user.permissions.includes(PERM.ADMIN_MANAGE_USERS);

  // Where a jurisdiction's tax is booked. Restricted to sales-tax
  // liabilities: a component pointed at an income account would quietly
  // turn tax collected into revenue.
  const taxLiabilityAccounts = canAdmin
    ? await prisma.account.findMany({
        where: { isActive: true, subType: "SALES_TAX_PAYABLE" },
        orderBy: { number: "asc" },
        select: { id: true, number: true, name: true },
      })
    : [];

  if (!canAdmin && !canManageStock) {
    return (
      <QbWindow icon={<IconSettings />} title="Preferences">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view company preferences.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const chequeTemplates = canManageStock
    ? await prisma.chequeTemplate.findMany({
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      })
    : [];

  const [company, roles, users, terms, taxCodes] = canAdmin
    ? await Promise.all([
    prisma.companySettings.findUnique({ where: { id: "default" } }),
    prisma.role.findMany({
      orderBy: { code: "asc" },
      include: {
        permissions: { include: { permission: { select: { key: true } } } },
        _count: { select: { users: true } },
      },
    }),
    prisma.user.findMany({
      orderBy: { employeeCode: "asc" },
      include: { role: { select: { code: true, name: true } } },
    }),
    // The usage counts matter: nobody should retire a terms option or a
    // tax code under the impression that nothing points at it.
    prisma.terms.findMany({
      orderBy: { netDays: "asc" },
      include: { _count: { select: { invoices: true, bills: true } } },
    }),
    prisma.taxCode.findMany({
      orderBy: { code: "asc" },
      include: {
        _count: { select: { invoices: true } },
        components: {
          orderBy: { sortOrder: "asc" },
          include: { account: { select: { number: true, name: true } } },
        },
      },
    }),
      ])
    : ([null, [], [], [], []] as const);

  // The permissions worth calling out on their own line, because they are
  // the ones that decide whether money and cost are visible.
  const KEY_PERMISSIONS = [
    PERM.INVENTORY_VIEW_COST,
    PERM.INVENTORY_VIEW_MARGIN,
    PERM.PRICING_SELL_BELOW_MIN,
    PERM.PRICING_APPROVE_OVERRIDE,
    PERM.REPORTS_VIEW_PROFIT,
    PERM.AUDIT_VIEW,
  ];

  return (
    <QbWindow icon={<IconSettings />} title="Preferences" subtitle={canAdmin && !canManageStock ? "— read-only" : undefined} bodyClassName="bg-qb-chrome">
      <div className="p-2 space-y-2">
        {canAdmin ? (
          <QbBanner variant="warn">
            Changes here take effect on new documents. Anything already
            issued keeps what it was issued with — an invoice snapshots its
            own tax rate, and a printed cheque its own company details.
          </QbBanner>
        ) : null}
        {canAdmin ? (
          <div className="text-qb">
            <a href="/dashboard/settings/import" className="text-qb-blue hover:underline">
              Import parts, customers and vendors from CSV…
            </a>
          </div>
        ) : null}

        {canAdmin ? (
        <>
        {/*
          Full width, not side by side. The users table needs real room for
          a name column — squeezed into half a screen it collapsed to 50px
          and every name was clipped.
        */}
        <div className="space-y-2">
          <QbFieldset legend="Company">
            <CompanySettingsForm
              initial={{
                legalName: company?.legalName ?? "Gill Truck Parts",
                address1: company?.address1 ?? null,
                city: company?.city ?? null,
                state: company?.state ?? null,
                postalCode: company?.postalCode ?? null,
                phone: company?.phone ?? null,
                email: company?.email ?? null,
                taxId: company?.taxId ?? null,
                fiscalYearStartMonth: company?.fiscalYearStartMonth ?? 1,
                allowPriceOverride: company?.allowPriceOverride ?? true,
                defaultTaxCodeId: company?.defaultTaxCodeId ?? null,
                currencyCode: company?.currencyCode ?? "USD",
              }}
              taxCodes={taxCodes.map((t) => ({
                id: t.id, code: t.code, name: t.name, rate: num(t.rate),
              }))}
            />
          </QbFieldset>

          <QbFieldset legend="Users">
            {canManageUsers ? (
              <UsersPanel
                users={users.map((u) => ({
                  id: u.id,
                  employeeCode: u.employeeCode,
                  email: u.email,
                  fullName: u.fullName,
                  roleCode: u.role.code,
                  roleName: u.role.name,
                  isActive: u.isActive,
                  hasOverrideCode: u.overrideCodeHash !== null,
                  lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
                  isSelf: u.id === user.id,
                }))}
                rolesThatApprove={ROLES_THAT_APPROVE}
              />
            ) : (
              <div className="p-3">
                <QbBanner variant="warn" title="Read-only">
                  Managing users needs the Manage users permission.
                </QbBanner>
              </div>
            )}
          </QbFieldset>
        </div>

        <QbFieldset legend="Permission Matrix — who can see cost and approve discounts">
          <div className="overflow-x-auto">
            <table className="qb-grid bg-white min-w-[760px]">
              <thead>
                <tr>
                  <th style={{ width: 281 }}>Permission</th>
                  {roles.map((r) => (
                    <th key={r.id} className="text-center" style={{ width: 152 }}>
                      {ROLE_LABELS[r.code as RoleCodeName] ?? r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {KEY_PERMISSIONS.map((perm) => (
                  <tr key={perm}>
                    <td className="qb-cell-wrap" title={PERMISSION_CATALOG[perm]?.description}>
                      {PERMISSION_CATALOG[perm]?.description ?? perm}
                    </td>
                    {roles.map((role) => {
                      const has = role.permissions.some((p) => p.permission.key === perm);
                      return (
                        <td
                          key={role.id}
                          className={cn(
                            "text-center font-bold",
                            has ? "text-qb-greenDark bg-qb-okBg" : "text-qb-red bg-qb-errBg",
                          )}
                        >
                          {has ? "YES" : "NO"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="qb-group-row">
                  <td>Max discount below minimum</td>
                  {roles.map((role) => (
                    <td key={role.id} className="text-center font-bold">
                      {num(role.maxDiscountPct) > 0
                        ? formatPercent(num(role.maxDiscountPct), 0)
                        : "—"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="text-qb-inkMuted">Users in role</td>
                  {roles.map((role) => (
                    <td key={role.id} className="text-center text-qb-inkMuted">
                      {role._count.users}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="text-qb-xs text-qb-inkMuted pt-1">
            Grants live in the database and are re-synced from src/lib/permissions.ts by the
            seed, so the code and the data cannot drift apart silently.
          </div>
        </QbFieldset>

        <QbFieldset legend="Terms & Sales Tax">
          <TermsAndTaxPanel
            terms={terms.map((t) => ({
              id: t.id, name: t.name, netDays: t.netDays,
              discountPct: num(t.discountPct), discountDays: t.discountDays,
              isActive: t.isActive, inUse: t._count.invoices + t._count.bills,
            }))}
            taxCodes={taxCodes.map((t) => ({
              id: t.id, code: t.code, name: t.name, rate: num(t.rate),
              isActive: t.isActive, inUse: t._count.invoices,
              components: t.components.map((c) => ({
                id: c.id,
                name: c.name,
                authority: c.authority,
                rate: num(c.rate),
                accountId: c.accountId,
                accountLabel: c.account
                  ? c.account.number + " " + c.account.name
                  : null,
                isActive: c.isActive,
              })),
            }))}
            taxAccounts={taxLiabilityAccounts}
          />
        </QbFieldset>
        </>
        ) : null}

        {canManageStock ? (
          <div id="cheque-stock" className="scroll-mt-2">
            <QbFieldset legend="Cheque Stock & Print Alignment">
              <div className="p-2">
                <ChequeTemplateSettings
                  rows={chequeTemplates.map((t) => ({
                    id: t.id,
                    name: t.name,
                    layout: t.layout,
                    position: t.position,
                    offsetXmm: num(t.offsetXmm),
                    offsetYmm: num(t.offsetYmm),
                    isDefault: t.isDefault,
                    isActive: t.isActive,
                  }))}
                />
              </div>
            </QbFieldset>
          </div>
        ) : null}
      </div>
    </QbWindow>
  );
}
