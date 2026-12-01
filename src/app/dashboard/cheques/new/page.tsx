import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconCheque } from "@/components/qb/icons";
import { ChequeForm } from "@/components/banking/ChequeForm";

export const metadata = { title: "Print Cheque" };

/**
 * Everything the cheque writer needs, loaded once.
 *
 * Open bills and open payroll entries are small sets here (a shop has tens,
 * not thousands), so they ship with the page and the pickers filter them in
 * the browser. If a deployment ever grows a four-figure A/P ledger this is
 * the seam to turn into a search endpoint — the picker component already
 * takes its rows as a prop.
 */
export default async function NewChequePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const canWrite = user.permissions.includes(PERM.BANKING_WRITE_CHEQUE);
  if (!canWrite) {
    return (
      <QbWindow icon={<IconCheque />} title="Print Cheque">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot write cheques.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const [
    bankAccounts,
    templates,
    vendors,
    employees,
    expenseAccounts,
    openBills,
    openPayroll,
    company,
  ] = await Promise.all([
    prisma.bankAccount.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      include: { account: { select: { number: true, name: true } } },
    }),
    prisma.chequeTemplate.findMany({
      where: { isActive: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    }),
    prisma.vendor.findMany({
      where: { isActive: true },
      orderBy: { companyName: "asc" },
      select: { id: true, vendorNo: true, companyName: true },
    }),
    prisma.user.findMany({
      where: { isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, employeeCode: true, fullName: true },
    }),
    // Anything a disbursement could legitimately be charged to.
    //
    // Excluded on purpose:
    //   income        — a cheque that debits revenue is almost always a miscode
    //   BANK          — including the account being drawn on, which would net
    //                   the cheque to nothing
    //   A/R, A/P,     — these are controlled by their subledgers. A direct GL
    //   inventory,      hit leaves the subledger and the control account
    //   accrued pay     disagreeing, which is exactly what `npm run verify`
    //                   and the valuation report assert must never happen.
    //                   Bills and payroll reach their control accounts
    //                   through a BILL or PAYROLL stub line instead.
    prisma.account.findMany({
      where: {
        isActive: true,
        type: {
          in: ["EXPENSE", "OTHER_EXPENSE", "COST_OF_GOODS_SOLD", "LIABILITY", "ASSET"],
        },
        subType: {
          notIn: ["BANK", "ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "INVENTORY"],
        },
        number: { notIn: [SYSTEM_ACCOUNTS.ACCRUED_PAYROLL] },
      },
      orderBy: { number: "asc" },
      select: { id: true, number: true, name: true, type: true },
    }),
    prisma.bill.findMany({
      where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, balanceDue: { gt: 0 } },
      orderBy: [{ dueDate: "asc" }, { billDate: "asc" }],
      select: {
        id: true,
        billNo: true,
        vendorId: true,
        billDate: true,
        dueDate: true,
        total: true,
        balanceDue: true,
        memo: true,
        vendor: { select: { companyName: true } },
      },
    }),
    prisma.payrollEntry.findMany({
      where: { status: "OPEN", balanceDue: { gt: 0 } },
      orderBy: { payDate: "asc" },
      select: {
        id: true,
        reference: true,
        employeeId: true,
        periodStart: true,
        periodEnd: true,
        payDate: true,
        grossPay: true,
        deductions: true,
        netPay: true,
        balanceDue: true,
        employee: { select: { fullName: true } },
      },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
  ]);

  if (bankAccounts.length === 0) {
    return (
      <QbWindow icon={<IconCheque />} title="Print Cheque">
        <div className="p-3">
          <QbBanner variant="warn" title="No bank account is set up">
            A cheque has to be drawn on a bank account. Add one under Settings
            before writing cheques.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const companyAddress = company
    ? [
        company.address1,
        [company.city, company.state].filter(Boolean).join(", ") +
          (company.postalCode ? " " + company.postalCode : ""),
        company.phone,
      ]
        .filter((part) => part && part.trim().length > 0)
        .join("\n")
    : null;

  return (
    <ChequeForm
      canPrint={user.permissions.includes(PERM.BANKING_PRINT_CHEQUE)}
      companyName={company?.legalName ?? "Gill Truck Parts"}
      companyAddress={companyAddress}
      bankAccounts={bankAccounts.map((b) => ({
        id: b.id,
        name: b.name,
        currency: b.currency,
        institutionName: b.institutionName,
        institutionAddress: b.institutionAddress,
        routingNumber: b.routingNumber,
        accountNumber: b.accountNumber,
        nextChequeNumber: b.nextChequeNumber,
        glLabel: b.account.number + " — " + b.account.name,
      }))}
      templates={templates.map((t) => ({
        id: t.id,
        name: t.name,
        layout: t.layout,
        isDefault: t.isDefault,
      }))}
      vendors={vendors}
      employees={employees}
      expenseAccounts={expenseAccounts}
      openBills={openBills.map((b) => ({
        id: b.id,
        billNo: b.billNo,
        vendorId: b.vendorId,
        vendorName: b.vendor.companyName,
        billDate: b.billDate.toISOString(),
        dueDate: b.dueDate ? b.dueDate.toISOString() : null,
        total: num(b.total),
        balanceDue: num(b.balanceDue),
        memo: b.memo,
      }))}
      openPayroll={openPayroll.map((p) => ({
        id: p.id,
        reference: p.reference,
        employeeId: p.employeeId,
        employeeName: p.employee.fullName,
        periodStart: p.periodStart.toISOString(),
        periodEnd: p.periodEnd.toISOString(),
        payDate: p.payDate.toISOString(),
        grossPay: num(p.grossPay),
        deductions: num(p.deductions),
        netPay: num(p.netPay),
        balanceDue: num(p.balanceDue),
      }))}
    />
  );
}
