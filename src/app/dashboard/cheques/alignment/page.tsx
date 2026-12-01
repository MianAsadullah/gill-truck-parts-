import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { PrintTrigger } from "@/app/dashboard/invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Cheque Alignment Test" };

/**
 * The alignment test page.
 *
 * Prints the outline of the cheque block exactly where a real cheque would
 * land, on ordinary paper, with a millimetre scale down each edge. Hold it
 * against a blank cheque up to the light and the error can be read straight
 * off the rule.
 *
 * Deliberately NOT a real cheque: no payee, no amount, no MICR line, and a
 * TEST PAGE watermark. Calibrating by printing live cheques burns numbered
 * stock, and a number spent on a misfeed is spent whether or not anything
 * legible came out.
 */
export default async function ChequeAlignmentPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (
    !user.permissions.includes(PERM.BANKING_MANAGE_TEMPLATES) &&
    !user.permissions.includes(PERM.BANKING_PRINT_CHEQUE)
  ) {
    redirect("/dashboard");
  }

  const params = await searchParams;

  const template = params.template
    ? await prisma.chequeTemplate.findUnique({ where: { id: params.template } })
    : await prisma.chequeTemplate.findFirst({
        where: { isActive: true },
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      });
  if (!template) notFound();

  const offsetX = num(template.offsetXmm);
  const offsetY = num(template.offsetYmm);
  const position = template.position;
  const showStub = template.layout !== "CHEQUE_ONLY";

  const padTop = position === "BOTTOM" ? "4.2in" : position === "MIDDLE" ? "2.1in" : "0";

  // A tick every 10mm down each edge, so the error can be read directly.
  const ticks = Array.from({ length: 26 }, (_, i) => i * 10);

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <PrintTrigger />

      <div className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border px-3 py-2 flex items-center gap-2 flex-wrap">
        <button type="button" className="qb-btn" data-print-button="true">
          Print test page
        </button>
        <a href="/dashboard/settings#cheque-stock" className="qb-btn">
          Back to alignment settings
        </a>
        <span className="text-qb-xs text-qb-inkMuted ml-auto">
          Print on plain paper. Current offset: {offsetX.toFixed(1)}mm across,{" "}
          {offsetY.toFixed(1)}mm down.
        </span>
      </div>

      <div className="qb-no-print bg-qb-okBg border-b border-qb-green px-3 py-2 text-qb-xs">
        Hold this against a blank cheque up to the light. If the outline sits{" "}
        <strong>2mm above</strong> where the cheque&rsquo;s own box is, enter{" "}
        <strong>+2</strong> in &ldquo;Down&rdquo;. If it sits{" "}
        <strong>3mm right</strong>, enter <strong>−3</strong> in
        &ldquo;Across&rdquo;.
      </div>

      <div className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[8.5in] min-h-[11in] p-[0.5in] text-qb-ink relative">
        {/* Millimetre rules down the left and across the top of the
            printable area, so the gap can be measured without a ruler. */}
        <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
          {ticks.map((mm) => (
            <div
              key={"v" + mm}
              className="absolute left-0 flex items-center gap-1"
              style={{ top: "calc(0.5in + " + mm + "mm)" }}
            >
              <div
                className="bg-black"
                style={{ width: mm % 50 === 0 ? "7mm" : "3.5mm", height: "0.3mm" }}
              />
              {mm % 50 === 0 ? (
                <span className="text-[7pt] font-qbMono leading-none">{mm}</span>
              ) : null}
            </div>
          ))}
          {ticks.slice(0, 22).map((mm) => (
            <div
              key={"h" + mm}
              className="absolute top-0 flex flex-col items-center gap-1"
              style={{ left: "calc(0.5in + " + mm + "mm)" }}
            >
              <div
                className="bg-black"
                style={{ height: mm % 50 === 0 ? "7mm" : "3.5mm", width: "0.3mm" }}
              />
              {mm % 50 === 0 ? (
                <span className="text-[7pt] font-qbMono leading-none">{mm}</span>
              ) : null}
            </div>
          ))}
        </div>

        <div
          style={{
            transform: "translate(" + offsetX + "mm, " + offsetY + "mm)",
            paddingTop: padTop,
          }}
        >
          {/* The cheque outline, at the same size the real one prints. */}
          <div className="relative border-2 border-dashed border-black h-[76mm] px-6 py-5">
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <span className="text-[40px] font-bold tracking-[0.3em] text-black/15 rotate-[-14deg]">
                TEST PAGE
              </span>
            </div>

            <div className="flex items-start justify-between">
              <div className="text-qb-xs font-qbMono">COMPANY NAME + ADDRESS</div>
              <div className="text-qb-xs font-qbMono">BANK NAME</div>
              <div className="text-qb-xs font-qbMono">CHEQUE No.</div>
            </div>

            <div className="flex justify-end mt-5">
              <span className="w-[170px] border-b border-black text-center text-qb-xs font-qbMono">
                DATE
              </span>
            </div>

            <div className="flex items-end gap-3 mt-4">
              <span className="text-[7pt] uppercase w-[64px] shrink-0">
                Pay to the order of
              </span>
              <span className="flex-1 border-b border-black text-qb-xs font-qbMono">
                PAYEE NAME
              </span>
              <span className="w-[170px] border border-black text-right px-2 text-qb-xs font-qbMono">
                AMOUNT BOX
              </span>
            </div>

            <div className="mt-4 border-b border-black text-qb-xs font-qbMono">
              AMOUNT IN WORDS
            </div>

            <div className="flex items-end gap-8 mt-7">
              <span className="flex-1 border-b border-black text-qb-xs font-qbMono">
                MEMO
              </span>
              <span className="w-[260px] border-b border-black text-qb-xs font-qbMono">
                SIGNATURE (left blank)
              </span>
            </div>

            <div className="text-qb-xs font-qbMono tracking-[0.18em] pt-2">
              MICR LINE POSITION
            </div>
          </div>

          {showStub ? (
            <div className="border-2 border-dashed border-black mt-3 h-[60mm] p-4">
              <div className="text-qb-xs font-qbMono">
                VOUCHER / STUB — payment detail lines print here
              </div>
            </div>
          ) : null}
        </div>

        <div className="absolute bottom-[0.4in] left-[0.5in] right-[0.5in] text-[8pt] font-qbMono border-t border-black pt-1 flex justify-between">
          <span>
            {template.name} · {template.layout} · {position}
          </span>
          <span>
            offset {offsetX.toFixed(1)}mm across, {offsetY.toFixed(1)}mm down
          </span>
        </div>
      </div>
    </div>
  );
}
