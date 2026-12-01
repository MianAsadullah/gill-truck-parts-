import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { ChequePreview } from "@/components/banking/ChequePreview";
import { PrintTrigger } from "@/app/dashboard/invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Print Cheque" };

/**
 * The printable cheque.
 *
 * Laid out on letter stock with the cheque at the template's position and
 * the voucher beneath it, which is the ordinary three-to-a-page arrangement
 * a shop buys pre-printed. The template's millimetre offsets are applied as
 * a CSS translation so alignment can be nudged for a particular printer
 * without touching code.
 *
 * Opening this page does NOT post anything: posting happens when the cheque
 * is printed from the wizard or from the register, so a reprint of a cheque
 * that already posted cannot double-pay anything. A draft can be previewed
 * here and is watermarked so it cannot be mistaken for a live cheque.
 */
export default async function PrintChequePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.BANKING_VIEW_CHEQUE)) redirect("/dashboard");

  const { id } = await params;

  const [cheque, company] = await Promise.all([
    prisma.cheque.findUnique({
      where: { id },
      include: {
        bankAccount: true,
        template: true,
        lines: { orderBy: { lineNo: "asc" } },
      },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
  ]);
  if (!cheque) notFound();

  const companyAddress = company
    ? [
        company.address1,
        [company.city, company.state].filter(Boolean).join(", ") +
          (company.postalCode ? " " + company.postalCode : ""),
        company.phone,
      ]
        .filter((p) => p && p.trim().length > 0)
        .join("\n")
    : null;

  const offsetX = num(cheque.template?.offsetXmm ?? 0);
  const offsetY = num(cheque.template?.offsetYmm ?? 0);
  const position = cheque.template?.position ?? "TOP";

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <PrintTrigger />

      <div className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border px-3 py-2 flex items-center gap-2 flex-wrap">
        <button type="button" className="qb-btn" data-print-button="true">
          Print / Save as PDF
        </button>
        <a href={"/dashboard/cheques/" + cheque.id} className="qb-btn">
          Back to Cheque
        </a>
        <span className="text-qb-xs text-qb-inkMuted ml-auto">
          Load cheque stock, then sign the printed cheque by hand.
        </span>
      </div>

      {cheque.status !== "PRINTED" ? (
        <div className="qb-no-print bg-qb-warnBg border-b border-qb-amber px-3 py-2 text-qb-xs">
          <strong>
            {cheque.status === "VOID" ? "This cheque is void." : "This is a draft."}
          </strong>{" "}
          {cheque.status === "VOID"
            ? "It has been reversed and must not be presented."
            : "Nothing has been posted yet. Print it from the register to post it."}
        </div>
      ) : null}

      <div
        className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[8.5in] min-h-[11in] p-[0.5in] text-qb-ink"
      >
        <div
          style={{
            transform: "translate(" + offsetX + "mm, " + offsetY + "mm)",
            // BOTTOM stock puts the cheque below the voucher; pushing the
            // block down the sheet is what lines it up with the perforation.
            paddingTop: position === "BOTTOM" ? "4.2in" : position === "MIDDLE" ? "2.1in" : "0",
          }}
        >
          <ChequePreview
            print
            data={{
              chequeNumber: cheque.chequeNumber,
              payeeName: cheque.payeeName,
              paymentDate: cheque.paymentDate,
              amount: num(cheque.amount),
              amountInWords: cheque.amountInWords,
              memo: cheque.memo,
              currency: cheque.bankAccount.currency,
              companyName: company?.legalName ?? "Gill Truck Parts",
              companyAddress,
              bankName: cheque.bankAccount.institutionName,
              bankAddress: cheque.bankAccount.institutionAddress,
              routingNumber: cheque.bankAccount.routingNumber,
              accountNumber: cheque.bankAccount.accountNumber,
              layout: cheque.template?.layout ?? "CHEQUE_STUB",
              status: cheque.status,
              lines: cheque.lines.map((l) => ({
                lineDate: l.lineDate,
                description: l.description,
                amount: l.amount,
                tax: l.tax,
                total: l.total,
              })),
            }}
          />
        </div>
      </div>
    </div>
  );
}
