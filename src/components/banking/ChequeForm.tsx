"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, useFieldArray, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  chequeFormSchema,
  type ChequeFormValues,
} from "@/lib/validation/cheques";
import { saveCheque } from "@/server/actions/cheques";
import { amountInWords } from "@/lib/amount-in-words";
import { computeChequeTotals, chequeLineTotal } from "@/lib/cheque-math";
import { formatMoney, num, round2 } from "@/lib/money";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbSelect,
  QbCheckbox,
  QbBanner,
  QbFieldset,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import {
  IconCheque,
  IconBank,
  IconUser,
  IconPeople,
  IconGrid,
  IconFolder,
  IconEye,
  IconTrash,
  IconPlusCircle,
  IconPrinter,
  IconCheckCircle,
  IconArrowLeft,
  IconTile,
} from "@/components/qb/icons";
import { ChequePreview } from "@/components/banking/ChequePreview";
import { cn } from "@/lib/cn";

/* ══════════════════════════════════════════════════════════════ types ═══ */

export interface BankAccountOption {
  id: string;
  name: string;
  currency: string;
  institutionName: string | null;
  institutionAddress: string | null;
  routingNumber: string | null;
  accountNumber: string | null;
  nextChequeNumber: number;
  glLabel: string;
}

export interface TemplateOption {
  id: string;
  name: string;
  layout: string;
  isDefault: boolean;
}

export interface OpenBillRow {
  id: string;
  billNo: string;
  vendorId: string;
  vendorName: string;
  billDate: string;
  dueDate: string | null;
  total: number;
  balanceDue: number;
  memo: string | null;
}

export interface OpenPayrollRow {
  id: string;
  reference: string;
  employeeId: string;
  employeeName: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  grossPay: number;
  deductions: number;
  netPay: number;
  balanceDue: number;
}

interface Props {
  canPrint: boolean;
  companyName: string;
  companyAddress: string | null;
  bankAccounts: BankAccountOption[];
  templates: TemplateOption[];
  vendors: { id: string; vendorNo: string; companyName: string }[];
  employees: { id: string; employeeCode: string; fullName: string }[];
  expenseAccounts: { id: string; number: string; name: string; type: string }[];
  openBills: OpenBillRow[];
  openPayroll: OpenPayrollRow[];
}

const STEPS = ["Payment Details", "Print Cheque", "Complete"] as const;

function todayISO(): string {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

function isoToDateInput(iso: string): string {
  return iso.slice(0, 10);
}

/* ══════════════════════════════════════════════════════════════ form ═══ */

export function ChequeForm(props: Props) {
  const {
    canPrint,
    companyName,
    companyAddress,
    bankAccounts,
    templates,
    vendors,
    employees,
    expenseAccounts,
    openBills,
    openPayroll,
  } = props;

  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const [banner, setBanner] = React.useState<
    { variant: "err" | "warn" | "ok"; title: string; body?: string } | null
  >(null);
  const [pendingDuplicate, setPendingDuplicate] = React.useState<string | null>(null);
  const [picker, setPicker] = React.useState<"BILL" | "PAYROLL" | null>(null);
  const [addMenuOpen, setAddMenuOpen] = React.useState(false);
  const [saved, setSaved] = React.useState<{
    chequeId: string;
    chequeNumber: number;
    amount: number;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [previewOnly, setPreviewOnly] = React.useState(false);

  const defaultTemplate = templates.find((t) => t.isDefault) ?? templates[0] ?? null;

  const form = useForm<ChequeFormValues>({
    resolver: zodResolver(chequeFormSchema),
    mode: "onSubmit",
    defaultValues: {
      bankAccountId: bankAccounts[0]?.id ?? "",
      chequeNumber: null,
      payeeType: "VENDOR",
      vendorId: null,
      employeeId: null,
      otherPayeeName: null,
      paymentDate: todayISO(),
      memo: null,
      amountInWords: null,
      amountInWordsManual: false,
      templateId: defaultTemplate?.id ?? null,
      lines: [],
      duplicateAcknowledged: false,
    },
  });

  const { control, register, handleSubmit, setValue, formState } = form;
  const { errors } = formState;

  const lineArray = useFieldArray({ control, name: "lines" });

  // `useWatch` rather than `watch`: with a field array, `watch` does not
  // re-render on a nested edit in this version of RHF, which silently
  // staled the totals and the preview when this was first written.
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const bankAccountId = useWatch({ control, name: "bankAccountId" });
  const payeeType = useWatch({ control, name: "payeeType" });
  const vendorId = useWatch({ control, name: "vendorId" });
  const employeeId = useWatch({ control, name: "employeeId" });
  const otherPayeeName = useWatch({ control, name: "otherPayeeName" });
  const paymentDate = useWatch({ control, name: "paymentDate" });
  const chequeNumber = useWatch({ control, name: "chequeNumber" });
  const memo = useWatch({ control, name: "memo" });
  const manualWords = useWatch({ control, name: "amountInWordsManual" });
  const typedWords = useWatch({ control, name: "amountInWords" });
  const templateId = useWatch({ control, name: "templateId" });

  const bank = bankAccounts.find((b) => b.id === bankAccountId) ?? bankAccounts[0];
  const template = templates.find((t) => t.id === templateId) ?? defaultTemplate;

  const totals = React.useMemo(
    () =>
      computeChequeTotals(
        lines.map((l) => ({
          source: l.source,
          amount: num(l.amount),
          tax: num(l.tax),
        })),
      ),
    [lines],
  );

  const payeeName =
    payeeType === "VENDOR"
      ? (vendors.find((v) => v.id === vendorId)?.companyName ?? "")
      : payeeType === "EMPLOYEE"
        ? (employees.find((e) => e.id === employeeId)?.fullName ?? "")
        : (otherPayeeName ?? "");

  const autoWords = React.useMemo(
    () => amountInWords(totals.total, { currency: bank?.currency ?? "USD" }),
    [totals.total, bank?.currency],
  );

  // Keep the generated words in the field so what posts is what was shown.
  React.useEffect(() => {
    if (!manualWords) setValue("amountInWords", autoWords);
  }, [autoWords, manualWords, setValue]);

  /* ── adding stub lines ─────────────────────────────────────────────── */

  const addManualLine = React.useCallback(() => {
    lineArray.append({
      source: "MANUAL",
      lineDate: paymentDate || todayISO(),
      description: "",
      amount: 0,
      tax: 0,
      billId: null,
      payrollId: null,
      accountId: null,
    });
    setAddMenuOpen(false);
  }, [lineArray, paymentDate]);

  const addBills = React.useCallback(
    (rows: OpenBillRow[]) => {
      for (const b of rows) {
        lineArray.append({
          source: "BILL",
          lineDate: isoToDateInput(b.billDate),
          description:
            "Bill " + b.billNo + (b.memo ? " — " + b.memo : "") + " (" + b.vendorName + ")",
          // A bill's balance already includes its tax, so the whole figure
          // goes in Amount and Tax stays zero. Splitting it again here
          // would double-count the tax on the stub.
          amount: b.balanceDue,
          tax: 0,
          billId: b.id,
          payrollId: null,
          accountId: null,
        });
      }
      setPicker(null);
    },
    [lineArray],
  );

  const addPayroll = React.useCallback(
    (rows: OpenPayrollRow[]) => {
      for (const p of rows) {
        lineArray.append({
          source: "PAYROLL",
          lineDate: isoToDateInput(p.payDate),
          description:
            "Payroll " +
            p.reference +
            " — " +
            new Date(p.periodStart).toLocaleDateString("en-US") +
            " to " +
            new Date(p.periodEnd).toLocaleDateString("en-US"),
          amount: p.balanceDue,
          tax: 0,
          billId: null,
          payrollId: p.id,
          accountId: null,
        });
      }
      setPicker(null);
    },
    [lineArray],
  );

  /* ── changing payee type clears lines that no longer apply ─────────── */

  const changePayeeType = (next: ChequeFormValues["payeeType"]) => {
    const incompatible = lines.some(
      (l) =>
        (l.source === "BILL" && next !== "VENDOR") ||
        (l.source === "PAYROLL" && next !== "EMPLOYEE"),
    );
    if (incompatible) {
      const ok = window.confirm(
        "Switching the payment type removes the bill or payroll lines already on this cheque. Continue?",
      );
      if (!ok) return;
      // Walk backwards: removing by index shifts everything after it.
      for (let i = lines.length - 1; i >= 0; i--) {
        const src = lines[i].source;
        if ((src === "BILL" && next !== "VENDOR") || (src === "PAYROLL" && next !== "EMPLOYEE")) {
          lineArray.remove(i);
        }
      }
    }
    setValue("payeeType", next);
    setValue("vendorId", null);
    setValue("employeeId", null);
    setValue("otherPayeeName", null);
  };

  /* ── submit ────────────────────────────────────────────────────────── */

  const submit = async (values: ChequeFormValues, print: boolean) => {
    setSubmitting(true);
    setBanner(null);
    try {
      const res = await saveCheque(values, { print });

      if (!res.ok) {
        if (res.duplicateWarning) {
          setPendingDuplicate(res.duplicateWarning);
          return;
        }
        setBanner({ variant: "err", title: "Could not save this cheque", body: res.error });
        if (res.fieldErrors) {
          for (const [path, message] of Object.entries(res.fieldErrors)) {
            form.setError(path as never, { type: "server", message });
          }
        }
        return;
      }

      setSaved({
        chequeId: res.data.chequeId,
        chequeNumber: res.data.chequeNumber,
        amount: res.data.amount,
      });
      setStep(2);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDuplicate = async () => {
    setValue("duplicateAcknowledged", true);
    setPendingDuplicate(null);
    // Re-run through the resolver so the acknowledged flag is validated with
    // everything else rather than posted on its own.
    await handleSubmit((v) => submit(v, canPrint && step === 1))();
  };

  const previewData = {
    chequeNumber: chequeNumber ?? bank?.nextChequeNumber ?? null,
    payeeName,
    paymentDate: paymentDate || null,
    amount: totals.total,
    amountInWords: manualWords ? (typedWords ?? "") : autoWords,
    memo: memo ?? null,
    currency: bank?.currency ?? "USD",
    companyName,
    companyAddress,
    bankName: bank?.institutionName ?? null,
    bankAddress: bank?.institutionAddress ?? null,
    routingNumber: bank?.routingNumber ?? null,
    accountNumber: bank?.accountNumber ?? null,
    layout: previewOnly ? "CHEQUE_ONLY" : (template?.layout ?? "CHEQUE_STUB"),
    lines: lines.map((l) => ({
      lineDate: l.lineDate,
      description: l.description || "—",
      amount: num(l.amount),
      tax: num(l.tax),
      total: chequeLineTotal({ source: l.source, amount: l.amount, tax: l.tax }),
    })),
  };

  /* ══════════════════════════════════════════════════════════ render ═══ */

  return (
    <QbWindow
      icon={<IconCheque />}
      title="Print Cheque"
      subtitle="— create and print a cheque for vendors, employees, or other payments"
      toolbar={<Stepper step={step} />}
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {banner ? (
          <QbBanner variant={banner.variant} title={banner.title}>
            {banner.body}
          </QbBanner>
        ) : null}

        {!canPrint && step < 2 ? (
          <QbBanner variant="warn" title="You can prepare this cheque but not print it">
            Your role may save a draft. Posting it to the general ledger needs
            the Print Cheque permission, which keeps the person who raises a
            payment separate from the person who releases it.
          </QbBanner>
        ) : null}

        {step === 2 && saved ? (
          <CompleteStep
            saved={saved}
            payeeName={payeeName}
            onAnother={() => {
              form.reset();
              setSaved(null);
              setStep(0);
            }}
            onOpen={() => router.push("/dashboard/cheques/" + saved.chequeId)}
            onPrint={() =>
              window.open("/dashboard/cheques/" + saved.chequeId + "/print", "_blank")
            }
          />
        ) : (
          <div className="grid grid-cols-1 min-[2250px]:grid-cols-[minmax(0,1fr)_minmax(820px,38%)] gap-3 items-start">
            {/* ─────────────────────────── left: the form ───────────── */}
            <div className="space-y-3">
              <QbFieldset legend="Payment Type">
                <div className="flex flex-wrap gap-2 p-2">
                  <PayeeTypeButton
                    active={payeeType === "VENDOR"}
                    icon={<IconUser />}
                    label="Vendor Payment"
                    onClick={() => changePayeeType("VENDOR")}
                  />
                  <PayeeTypeButton
                    active={payeeType === "EMPLOYEE"}
                    icon={<IconPeople />}
                    label="Employee Payment"
                    onClick={() => changePayeeType("EMPLOYEE")}
                  />
                  <PayeeTypeButton
                    active={payeeType === "OTHER"}
                    icon={<IconGrid />}
                    label="Other Payment"
                    onClick={() => changePayeeType("OTHER")}
                  />
                </div>
                {errors.payeeType ? (
                  <div className="px-2 pb-2 text-qb-xs text-qb-red">
                    {errors.payeeType.message}
                  </div>
                ) : null}
              </QbFieldset>

              <div className="qb-field-card">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
                  <QbField label="Bank Account" htmlFor="bankAccountId" required>
                    <QbSelect
                      id="bankAccountId"
                      {...register("bankAccountId")}
                      className="max-w-[420px]"
                    >
                      {bankAccounts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </QbSelect>
                  </QbField>

                  <QbField label="Cheque Number" htmlFor="chequeNumber" required>
                    <QbInput
                      id="chequeNumber"
                      type="number"
                      className="max-w-[220px] font-qbMono"
                      placeholder={String(bank?.nextChequeNumber ?? "")}
                      {...register("chequeNumber", {
                        setValueAs: (v) =>
                          v === "" || v === null || v === undefined ? null : Number(v),
                      })}
                    />
                    <span className="text-qb-xs text-qb-inkMuted ml-2">
                      blank = next in the book
                    </span>
                  </QbField>

                  <QbField label="Payee" required>
                    {payeeType === "VENDOR" ? (
                      <QbSelect
                        {...register("vendorId")}
                        className="max-w-[420px]"
                        aria-label="Vendor"
                      >
                        <option value="">-- select vendor --</option>
                        {vendors.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.companyName}
                          </option>
                        ))}
                      </QbSelect>
                    ) : payeeType === "EMPLOYEE" ? (
                      <QbSelect
                        {...register("employeeId")}
                        className="max-w-[420px]"
                        aria-label="Employee"
                      >
                        <option value="">-- select employee --</option>
                        {employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.fullName} ({e.employeeCode})
                          </option>
                        ))}
                      </QbSelect>
                    ) : (
                      <QbInput
                        {...register("otherPayeeName")}
                        className="max-w-[420px]"
                        placeholder="Pay to the order of"
                        aria-label="Payee name"
                      />
                    )}
                  </QbField>

                  <QbField label="Payment Date" htmlFor="paymentDate" required>
                    <QbInput
                      id="paymentDate"
                      type="date"
                      className="max-w-[220px]"
                      {...register("paymentDate")}
                    />
                  </QbField>
                </div>

                {(errors.vendorId || errors.employeeId || errors.otherPayeeName) && (
                  <div className="px-2 pb-2 text-qb-xs text-qb-red">
                    {errors.vendorId?.message ??
                      errors.employeeId?.message ??
                      errors.otherPayeeName?.message}
                  </div>
                )}

                <div className="border-t border-qb-line mt-2 pt-2">
                  <QbField label="Amount in Words" labelWidth={168}>
                    <QbInput
                      readOnly={!manualWords}
                      className={cn(
                        "max-w-[560px]",
                        !manualWords && "bg-qb-chrome text-qb-inkMuted",
                      )}
                      value={manualWords ? (typedWords ?? "") : autoWords}
                      onChange={(e) => setValue("amountInWords", e.target.value)}
                      aria-label="Amount in words"
                    />
                    <label className="flex items-center gap-2 ml-3 text-qb-xs whitespace-nowrap">
                      <QbCheckbox
                        checked={manualWords}
                        onChange={(e) => {
                          setValue("amountInWordsManual", e.target.checked);
                          if (e.target.checked) setValue("amountInWords", autoWords);
                        }}
                      />
                      Edit manually
                    </label>
                  </QbField>
                  {errors.amountInWords ? (
                    <div className="px-2 pb-1 text-qb-xs text-qb-red">
                      {errors.amountInWords.message}
                    </div>
                  ) : null}

                  <QbField label="Memo" htmlFor="memo" labelWidth={168}>
                    <QbInput
                      id="memo"
                      className="max-w-[560px]"
                      placeholder="prints on the cheque"
                      {...register("memo")}
                    />
                  </QbField>
                </div>
              </div>

              {/* ───────────────── stub lines ──────────────────────── */}
              <QbFieldset legend="Payment Details / Stub">
                <div className="px-2 pt-2 pb-1 flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <QbButton
                      type="button"
                      size="sm"
                      onClick={() => setAddMenuOpen((v) => !v)}
                      aria-haspopup="menu"
                      aria-expanded={addMenuOpen}
                    >
                      <IconPlusCircle /> Add Details
                    </QbButton>
                    {addMenuOpen ? (
                      <>
                        <div
                          className="fixed inset-0 z-30"
                          onClick={() => setAddMenuOpen(false)}
                          aria-hidden="true"
                        />
                        <div
                          role="menu"
                          className="absolute left-0 top-full mt-1 z-40 w-[290px] bg-white border border-qb-line rounded-qb-lg shadow-qb-pop py-1"
                        >
                          <AddMenuItem
                            icon={<IconFolder />}
                            label="Select Bills / Invoices"
                            disabled={payeeType !== "VENDOR"}
                            hint={payeeType !== "VENDOR" ? "vendor cheques only" : undefined}
                            onClick={() => {
                              setPicker("BILL");
                              setAddMenuOpen(false);
                            }}
                          />
                          <AddMenuItem
                            icon={<IconPeople />}
                            label="Select Payroll (Employee)"
                            disabled={payeeType !== "EMPLOYEE"}
                            hint={
                              payeeType !== "EMPLOYEE" ? "employee cheques only" : undefined
                            }
                            onClick={() => {
                              setPicker("PAYROLL");
                              setAddMenuOpen(false);
                            }}
                          />
                          <AddMenuItem
                            icon={<IconPlusCircle />}
                            label="Add Manual Line"
                            onClick={addManualLine}
                          />
                        </div>
                      </>
                    ) : null}
                  </div>

                  <span className="text-qb-xs text-qb-inkMuted">
                    Lines drawn from a bill or payroll settle that record when
                    the cheque posts.
                  </span>
                </div>

                <table className="qb-grid min-w-[1164px]">
                  <thead>
                    <tr>
                      <th style={{ width: 48 }}>#</th>
                      <th style={{ width: 170 }}>Date</th>
                      <th>Description</th>
                      <th style={{ width: 316 }}>Account</th>
                      <th style={{ width: 132 }} className="text-right">
                        Amount
                      </th>
                      <th style={{ width: 112 }} className="text-right">
                        Tax
                      </th>
                      <th style={{ width: 132 }} className="text-right">
                        Total
                      </th>
                      <th style={{ width: 56 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lineArray.fields.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="text-center text-qb-inkMuted py-6">
                          No payment details yet. Use <strong>Add Details</strong> to
                          pull in bills or payroll, or to type a line.
                        </td>
                      </tr>
                    ) : (
                      lineArray.fields.map((field, i) => {
                        const line = lines[i];
                        const locked = line?.source === "BILL" || line?.source === "PAYROLL";
                        return (
                          <tr key={field.id}>
                            <td className="text-qb-inkMuted">{i + 1}</td>
                            <td>
                              <QbInput
                                type="date"
                                className="w-full"
                                {...register(`lines.${i}.lineDate` as const)}
                                aria-label={"Line " + (i + 1) + " date"}
                              />
                            </td>
                            <td>
                              <QbInput
                                className="w-full"
                                readOnly={locked}
                                {...register(`lines.${i}.description` as const)}
                                aria-label={"Line " + (i + 1) + " description"}
                              />
                            </td>
                            <td>
                              {locked ? (
                                <span className="text-qb-xs text-qb-inkMuted">
                                  {line?.source === "BILL"
                                    ? "Accounts Payable"
                                    : "Accrued Payroll"}
                                </span>
                              ) : (
                                <QbSelect
                                  className="w-full"
                                  {...register(`lines.${i}.accountId` as const)}
                                  aria-label={"Line " + (i + 1) + " account"}
                                >
                                  <option value="">-- account --</option>
                                  {expenseAccounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.number} — {a.name}
                                    </option>
                                  ))}
                                </QbSelect>
                              )}
                            </td>
                            <td>
                              <QbInput
                                type="number"
                                step="0.01"
                                className="w-full text-right font-qbMono"
                                readOnly={locked}
                                {...register(`lines.${i}.amount` as const, {
                                  setValueAs: (v) => (v === "" ? 0 : Number(v)),
                                })}
                                aria-label={"Line " + (i + 1) + " amount"}
                              />
                            </td>
                            <td>
                              <QbInput
                                type="number"
                                step="0.01"
                                className="w-full text-right font-qbMono"
                                readOnly={locked}
                                {...register(`lines.${i}.tax` as const, {
                                  setValueAs: (v) => (v === "" ? 0 : Number(v)),
                                })}
                                aria-label={"Line " + (i + 1) + " tax"}
                              />
                            </td>
                            <td className="qb-grid-num font-bold">
                              {formatMoney(
                                chequeLineTotal({
                                  source: line?.source ?? "MANUAL",
                                  amount: line?.amount,
                                  tax: line?.tax,
                                }),
                              )}
                            </td>
                            <td className="text-center">
                              <button
                                type="button"
                                className="qb-btn-icon text-qb-red"
                                onClick={() => lineArray.remove(i)}
                                aria-label={"Remove line " + (i + 1)}
                                title="Remove line"
                              >
                                <IconTrash />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {errors.lines?.message ? (
                  <div className="px-2 py-1 text-qb-xs text-qb-red">
                    {errors.lines.message}
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <table className="qb-grid w-[420px]">
                    <tbody>
                      <tr>
                        <td>Subtotal</td>
                        <td className="qb-grid-num w-[160px]">
                          {formatMoney(totals.subtotal)}
                        </td>
                      </tr>
                      <tr>
                        <td>Tax</td>
                        <td className="qb-grid-num">{formatMoney(totals.taxTotal)}</td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr className="qb-total-row">
                        <td className="font-bold">
                          Total Payment ({bank?.currency ?? "USD"})
                        </td>
                        <td className="qb-grid-num font-bold">
                          {formatMoney(totals.total)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </QbFieldset>

              {/* ───────────────── template & printing ─────────────── */}
              <QbFieldset legend="Cheque Template & Printing">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 p-1">
                  <QbField label="Cheque Template" htmlFor="templateId" required>
                    <QbSelect
                      id="templateId"
                      {...register("templateId")}
                      className="max-w-[360px]"
                    >
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </QbSelect>
                  </QbField>
                  <QbField label="Drawn on">
                    <span className="text-qb-xs text-qb-inkMuted font-qbMono">
                      {bank?.glLabel}
                    </span>
                  </QbField>
                </div>
                <div className="px-2 pb-2 flex items-center gap-3 flex-wrap">
                  <p className="text-qb-xs text-qb-inkMuted flex-1 min-w-[320px]">
                    Printing opens your browser&apos;s print dialog, where the
                    printer and margins are chosen. The signature line is
                    always left blank for hand signing.
                  </p>
                  {templateId ? (
                    <a
                      href={"/dashboard/cheques/alignment?template=" + templateId}
                      target="_blank"
                      rel="noreferrer"
                      className="qb-btn qb-btn-sm"
                      title="Print an outline on plain paper to check alignment before using cheque stock"
                    >
                      <IconPrinter /> Print test page
                    </a>
                  ) : null}
                </div>
              </QbFieldset>
            </div>

            {/* ─────────────────────────── right: preview ───────────── */}
            <div className="min-[2250px]:sticky min-[2250px]:top-2 space-y-2 max-w-[1100px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <IconTile>
                    <IconEye />
                  </IconTile>
                  <span className="qb-card-heading">Cheque Preview</span>
                </div>
                <div className="flex items-stretch">
                  <button
                    type="button"
                    onClick={() => setPreviewOnly(false)}
                    className={cn(
                      "qb-btn rounded-r-none",
                      !previewOnly && "bg-qb-blue text-white border-qb-blue font-bold",
                    )}
                  >
                    Cheque + Stub
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewOnly(true)}
                    className={cn(
                      "qb-btn rounded-l-none border-l-0",
                      previewOnly && "bg-qb-blue text-white border-qb-blue font-bold",
                    )}
                  >
                    Cheque Only
                  </button>
                </div>
              </div>

              <ChequePreview data={previewData} />
            </div>
          </div>
        )}
      </div>

      {/* ───────────────────────────── action bar ──────────────────── */}
      {step < 2 ? (
        <div className="sticky bottom-0 bg-white border-t border-qb-line px-3 py-2 flex items-center gap-2">
          {step > 0 ? (
            <QbButton type="button" onClick={() => setStep(step - 1)}>
              <IconArrowLeft /> Back
            </QbButton>
          ) : (
            <QbButton type="button" onClick={() => router.push("/dashboard/cheques")}>
              Cancel
            </QbButton>
          )}

          <div className="ml-auto flex items-center gap-2">
            <span className="text-qb-xs text-qb-inkMuted mr-2">
              {lineArray.fields.length} line
              {lineArray.fields.length === 1 ? "" : "s"} ·{" "}
              <strong className="text-qb-ink font-qbMono">
                {formatMoney(totals.total)}
              </strong>
            </span>

            <QbButton
              type="button"
              disabled={submitting}
              onClick={handleSubmit((v) => submit(v, false))}
            >
              Save as Draft
            </QbButton>

            {step === 0 ? (
              <QbButton
                type="button"
                variant="primary"
                disabled={totals.total <= 0}
                onClick={() => setStep(1)}
              >
                Continue to Print
              </QbButton>
            ) : (
              <QbButton
                type="button"
                variant="primary"
                disabled={submitting || !canPrint}
                onClick={handleSubmit((v) => submit(v, true))}
                title={canPrint ? undefined : "You do not have permission to print cheques"}
              >
                <IconPrinter /> {submitting ? "Posting…" : "Print Cheque"}
              </QbButton>
            )}
          </div>
        </div>
      ) : null}

      {/* ───────────────────────────── pickers ─────────────────────── */}
      <BillPickerModal
        open={picker === "BILL"}
        onClose={() => setPicker(null)}
        rows={openBills.filter(
          (b) => b.vendorId === vendorId && !lines.some((l) => l.billId === b.id),
        )}
        vendorChosen={Boolean(vendorId)}
        onAdd={addBills}
      />

      <PayrollPickerModal
        open={picker === "PAYROLL"}
        onClose={() => setPicker(null)}
        rows={openPayroll.filter(
          (p) => p.employeeId === employeeId && !lines.some((l) => l.payrollId === p.id),
        )}
        employeeChosen={Boolean(employeeId)}
        onAdd={addPayroll}
      />

      <QbModal
        open={pendingDuplicate !== null}
        title="This looks like a payment you have already made"
        onClose={() => setPendingDuplicate(null)}
        closeOnBackdrop={false}
        width={620}
        footer={
          <>
            <QbButton onClick={() => setPendingDuplicate(null)}>
              Go back and check
            </QbButton>
            <QbButton variant="primary" onClick={confirmDuplicate}>
              This is a separate payment — continue
            </QbButton>
          </>
        }
      >
        <QbBanner variant="warn" title="Possible duplicate">
          {pendingDuplicate}
        </QbBanner>
        <p className="text-qb-xs text-qb-inkMuted mt-2">
          Nothing has been saved or posted. Continuing records this as a
          separate cheque, and the decision is written to the audit trail.
        </p>
      </QbModal>
    </QbWindow>
  );
}

/* ══════════════════════════════════════════════════════════ sub-parts ═══ */

function Stepper({ step }: { step: number }) {
  return (
    <div className="flex items-center gap-1">
      {STEPS.map((label, i) => {
        const done = i < step;
        const active = i === step;
        return (
          <React.Fragment key={label}>
            {i > 0 ? <span className="w-8 h-px bg-white/35" aria-hidden="true" /> : null}
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center text-qb-xs font-bold shrink-0",
                  active && "bg-white text-qb-blue",
                  done && "bg-white/90 text-qb-blue",
                  !active && !done && "bg-white/20 text-white/80",
                )}
              >
                {done ? <IconCheckCircle size={15} /> : i + 1}
              </span>
              <span
                className={cn(
                  "text-qb-xs whitespace-nowrap",
                  active ? "text-white font-bold" : "text-white/75",
                )}
              >
                {label}
              </span>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

function PayeeTypeButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex-1 min-w-[220px] flex items-center justify-center gap-2 px-4 h-[46px] rounded-qb-lg border transition-colors",
        active
          ? "bg-qb-blue text-white border-qb-blue font-bold shadow-qb-btn"
          : "bg-white text-qb-ink border-qb-line hover:bg-qb-hover",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function AddMenuItem({
  icon,
  label,
  hint,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "w-full flex items-center gap-3 px-3 py-2 text-left",
        disabled ? "text-qb-inkDisabled cursor-not-allowed" : "hover:bg-qb-hover",
      )}
    >
      <span className="text-qb-blue shrink-0">{icon}</span>
      <span className="flex-1 min-w-0">{label}</span>
      {hint ? <span className="text-qb-xs text-qb-inkMuted">{hint}</span> : null}
    </button>
  );
}

function CompleteStep({
  saved,
  payeeName,
  onAnother,
  onOpen,
  onPrint,
}: {
  saved: { chequeId: string; chequeNumber: number; amount: number };
  payeeName: string;
  onAnother: () => void;
  onOpen: () => void;
  onPrint: () => void;
}) {
  return (
    <div className="qb-field-card max-w-[760px] mx-auto text-center py-8 px-6">
      <div className="flex justify-center mb-3 text-qb-green">
        <IconCheckCircle size={44} />
      </div>
      <div className="text-qb-xl font-bold">
        Cheque #{saved.chequeNumber} posted
      </div>
      <p className="text-qb-md text-qb-inkMuted mt-2">
        {formatMoney(saved.amount)} to {payeeName}. The bank account has been
        credited and everything the stub referenced is marked paid.
      </p>
      <div className="flex items-center justify-center gap-2 mt-6 flex-wrap">
        <QbButton variant="primary" onClick={onPrint}>
          <IconPrinter /> Open printable cheque
        </QbButton>
        <QbButton onClick={onOpen}>View this cheque</QbButton>
        <QbButton onClick={onAnother}>Write another</QbButton>
      </div>
      <p className="text-qb-xs text-qb-inkMuted mt-6">
        Sign the printed cheque by hand. If it misprints, void it from the
        cheque register rather than reusing the number.
      </p>
    </div>
  );
}

/* ── pickers ───────────────────────────────────────────────────────── */

function BillPickerModal({
  open,
  onClose,
  rows,
  vendorChosen,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  rows: OpenBillRow[];
  vendorChosen: boolean;
  onAdd: (rows: OpenBillRow[]) => void;
}) {
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => {
    if (open) setPicked({});
  }, [open]);

  const chosen = rows.filter((r) => picked[r.id]);
  const total = chosen.reduce((s, r) => s + r.balanceDue, 0);

  return (
    <QbModal
      open={open}
      title="Select bills to pay"
      onClose={onClose}
      width={1040}
      footer={
        <>
          <span className="mr-auto text-qb-xs text-qb-inkMuted">
            {chosen.length} selected ·{" "}
            <strong className="text-qb-ink font-qbMono">{formatMoney(total)}</strong>
          </span>
          <QbButton onClick={onClose}>Cancel</QbButton>
          <QbButton
            variant="primary"
            disabled={chosen.length === 0}
            onClick={() => onAdd(chosen)}
          >
            Add {chosen.length || ""} to cheque
          </QbButton>
        </>
      }
    >
      {!vendorChosen ? (
        <QbBanner variant="warn" title="Choose a vendor first">
          Bills are listed for the vendor the cheque is made out to.
        </QbBanner>
      ) : rows.length === 0 ? (
        <QbBanner variant="ok" title="Nothing outstanding">
          This vendor has no unpaid bills that are not already on the cheque.
        </QbBanner>
      ) : (
        <table className="qb-grid">
          <thead>
            <tr>
              <th style={{ width: 54 }} />
              <th style={{ width: 170 }}>Bill No.</th>
              <th style={{ width: 140 }}>Date</th>
              <th style={{ width: 140 }}>Due</th>
              <th>Memo</th>
              <th style={{ width: 150 }} className="text-right">
                Total
              </th>
              <th style={{ width: 160 }} className="text-right">
                Outstanding
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const overdue = r.dueDate !== null && new Date(r.dueDate) < new Date();
              return (
                <tr
                  key={r.id}
                  className="cursor-pointer"
                  onClick={() => setPicked((p) => ({ ...p, [r.id]: !p[r.id] }))}
                >
                  <td className="text-center">
                    <QbCheckbox
                      checked={Boolean(picked[r.id])}
                      onChange={(e) =>
                        setPicked((p) => ({ ...p, [r.id]: e.target.checked }))
                      }
                      aria-label={"Select bill " + r.billNo}
                    />
                  </td>
                  <td className="font-qbMono">{r.billNo}</td>
                  <td className="font-qbMono">
                    {new Date(r.billDate).toLocaleDateString("en-US")}
                  </td>
                  <td className={cn("font-qbMono", overdue && "text-qb-red font-bold")}>
                    {r.dueDate ? new Date(r.dueDate).toLocaleDateString("en-US") : ""}
                  </td>
                  <td className="truncate" title={r.memo ?? ""}>
                    {r.memo ?? ""}
                  </td>
                  <td className="qb-grid-num">{formatMoney(r.total)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(r.balanceDue)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </QbModal>
  );
}

function PayrollPickerModal({
  open,
  onClose,
  rows,
  employeeChosen,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  rows: OpenPayrollRow[];
  employeeChosen: boolean;
  onAdd: (rows: OpenPayrollRow[]) => void;
}) {
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => {
    if (open) setPicked({});
  }, [open]);

  const chosen = rows.filter((r) => picked[r.id]);
  const total = chosen.reduce((s, r) => s + r.balanceDue, 0);

  return (
    <QbModal
      open={open}
      title="Select payroll to pay"
      onClose={onClose}
      width={1040}
      footer={
        <>
          <span className="mr-auto text-qb-xs text-qb-inkMuted">
            {chosen.length} selected ·{" "}
            <strong className="text-qb-ink font-qbMono">{formatMoney(total)}</strong>
          </span>
          <QbButton onClick={onClose}>Cancel</QbButton>
          <QbButton
            variant="primary"
            disabled={chosen.length === 0}
            onClick={() => onAdd(chosen)}
          >
            Add {chosen.length || ""} to cheque
          </QbButton>
        </>
      }
    >
      {!employeeChosen ? (
        <QbBanner variant="warn" title="Choose an employee first">
          Payroll is listed for the employee the cheque is made out to.
        </QbBanner>
      ) : rows.length === 0 ? (
        <QbBanner variant="ok" title="Nothing outstanding">
          This employee has no unpaid payroll that is not already on the cheque.
        </QbBanner>
      ) : (
        <table className="qb-grid">
          <thead>
            <tr>
              <th style={{ width: 54 }} />
              <th style={{ width: 230 }}>Reference</th>
              <th>Period</th>
              <th style={{ width: 150 }} className="text-right">
                Gross
              </th>
              <th style={{ width: 150 }} className="text-right">
                Deductions
              </th>
              <th style={{ width: 160 }} className="text-right">
                Net Due
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className="cursor-pointer"
                onClick={() => setPicked((p) => ({ ...p, [r.id]: !p[r.id] }))}
              >
                <td className="text-center">
                  <QbCheckbox
                    checked={Boolean(picked[r.id])}
                    onChange={(e) =>
                      setPicked((p) => ({ ...p, [r.id]: e.target.checked }))
                    }
                    aria-label={"Select payroll " + r.reference}
                  />
                </td>
                <td className="font-qbMono">{r.reference}</td>
                <td>
                  {new Date(r.periodStart).toLocaleDateString("en-US")} –{" "}
                  {new Date(r.periodEnd).toLocaleDateString("en-US")}
                </td>
                <td className="qb-grid-num">{formatMoney(r.grossPay)}</td>
                <td className="qb-grid-num text-qb-inkMuted">
                  {formatMoney(r.deductions)}
                </td>
                <td className="qb-grid-num font-bold">{formatMoney(r.balanceDue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </QbModal>
  );
}
