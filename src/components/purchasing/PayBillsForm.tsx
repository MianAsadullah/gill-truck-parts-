"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { settleBills } from "@/server/actions/bills";
import { saveCheque } from "@/server/actions/cheques";
import { round2, sumMoney } from "@/lib/money";
import { cn } from "@/lib/cn";
import { QbBanner } from "@/components/qb/Ui";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";
import { btnPlain, btnPrimary, control, fieldLabel, money, niceDate } from "@/components/purchasing/bills-kit";
import { Pager } from "@/components/purchasing/bills-ui";

/**
 * Pay Bills, the second tab of Vendor Bills & Payments.
 *
 * Tick the bills to settle; the payment amount fills with what is
 * outstanding and can be lowered to part-pay. The panel on the right says
 * how: supplier credits first if wanted, then a cheque, a bank transfer, or
 * credits alone. One payment is recorded per vendor.
 */

export interface PayableBill {
  id: string;
  billNo: string;
  vendorId: string;
  vendorName: string;
  billDate: string;
  dueDate: string | null;
  total: number;
  paid: number;
  balance: number;
}

/** Somewhere money is paid from: a chequebook, or a bank/card GL account. */
export interface PayFromOption {
  key: string;
  label: string;
  accountId: string;
  /** Set for a chequebook. */
  chequeBookId: string | null;
  nextChequeNumber: number | null;
}

type Method = "CHECK" | "ACH" | "CREDITS";
type StatusFilter = "open" | "unpaid" | "partial" | "overdue";
type DueFilter = "all" | "week" | "overdue" | "30";

const asNumber = (raw: string): number => {
  if (raw.trim() === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

function weekBounds(today: string): { from: string; to: string } {
  const d = new Date(today + "T00:00:00");
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  const mon = new Date(d);
  mon.setDate(d.getDate() - dow);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const f = (x: Date) =>
    x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
  return { from: f(mon), to: f(sun) };
}

function plusDays(today: string, n: number): string {
  const d = new Date(today + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function PayBillsForm({
  bills,
  creditsByVendor,
  payFrom,
  preselectedBillIds,
  preselectedVendorId,
  initialDue,
  canCredit,
  canCheque,
  today,
  tiles,
  tabs,
}: {
  bills: PayableBill[];
  creditsByVendor: Record<string, number>;
  payFrom: PayFromOption[];
  preselectedBillIds: string[];
  preselectedVendorId: string | null;
  initialDue: DueFilter;
  canCredit: boolean;
  canCheque: boolean;
  /** yyyy-mm-dd on the server, so both renders agree. */
  today: string;
  tiles: React.ReactNode;
  tabs: React.ReactNode;
}) {
  const router = useRouter();

  const vendors = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const b of bills) m.set(b.vendorId, b.vendorName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [bills]);

  const [vendorFilter, setVendorFilter] = React.useState(
    preselectedVendorId && vendors.some(([id]) => id === preselectedVendorId) ? preselectedVendorId : "",
  );
  const [status, setStatus] = React.useState<StatusFilter>("open");
  const [due, setDue] = React.useState<DueFilter>(initialDue);
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(10);

  const [amounts, setAmounts] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const b of bills) if (preselectedBillIds.includes(b.id)) out[b.id] = b.balance.toFixed(2);
    return out;
  });

  const firstChequeBook = payFrom.find((p) => p.chequeBookId);
  const [method, setMethod] = React.useState<Method>("CHECK");
  const [payFromKey, setPayFromKey] = React.useState(firstChequeBook?.key ?? payFrom[0]?.key ?? "");
  const [paymentDate, setPaymentDate] = React.useState(today);
  const [reference, setReference] = React.useState("");
  const [referenceTouched, setReferenceTouched] = React.useState(false);
  const [memo, setMemo] = React.useState("");
  const [memoTouched, setMemoTouched] = React.useState(false);
  const [useCredits, setUseCredits] = React.useState(false);
  const [creditCap, setCreditCap] = React.useState<string>("max");

  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"save" | "cheque" | "credits" | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);

  const source = payFrom.find((p) => p.key === payFromKey) ?? null;

  // The cheque number follows the chequebook until someone types one.
  React.useEffect(() => {
    if (referenceTouched) return;
    if (method === "CHECK" && source?.nextChequeNumber) {
      setReference(String(source.nextChequeNumber).padStart(6, "0"));
    } else {
      setReference("");
    }
  }, [method, source, referenceTouched]);

  /* ── rows ───────────────────────────────────────────────────────── */

  const week = weekBounds(today);
  const q = search.trim().toLowerCase();
  const filtered = bills.filter((b) => {
    if (vendorFilter && b.vendorId !== vendorFilter) return false;
    const overdue = !!b.dueDate && b.dueDate < today;
    if (status === "unpaid" && b.paid > 0) return false;
    if (status === "partial" && b.paid <= 0) return false;
    if (status === "overdue" && !overdue) return false;
    if (due === "overdue" && !overdue) return false;
    if (due === "week" && !(b.dueDate && b.dueDate >= week.from && b.dueDate <= week.to)) return false;
    if (due === "30" && !(b.dueDate && b.dueDate <= plusDays(today, 30))) return false;
    if (q && !(b.vendorName.toLowerCase().includes(q) || b.billNo.toLowerCase().includes(q))) return false;
    return true;
  });
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * perPage, current * perPage);

  const chosen = bills
    .map((b) => ({ bill: b, amount: round2(asNumber(amounts[b.id] ?? "")), raw: amounts[b.id] }))
    .filter((r) => r.raw !== undefined);
  const paying = chosen.filter((r) => r.amount > 0);
  const total = sumMoney(paying.map((r) => r.amount));
  const over = chosen.find((r) => r.amount > r.bill.balance + 0.005);
  const vendorIds = [...new Set(chosen.map((r) => r.bill.vendorId))];

  /* ── credits ────────────────────────────────────────────────────── */

  const creditPool = vendorIds.length
    ? round2(vendorIds.reduce((s, v) => s + (creditsByVendor[v] ?? 0), 0))
    : round2(Object.values(creditsByVendor).reduce((s, v) => s + v, 0));
  // Credits only settle the same vendor's bills.
  const applicable = round2(
    vendorIds.reduce((s, v) => {
      const owed = sumMoney(paying.filter((r) => r.bill.vendorId === v).map((r) => r.amount));
      return s + Math.min(creditsByVendor[v] ?? 0, owed);
    }, 0),
  );
  const capOptions = React.useMemo(() => {
    const opts = new Set<number>();
    if (applicable > 0) {
      opts.add(applicable);
      for (const f of [0.75, 0.5, 0.25]) {
        const v = round2(applicable * f);
        if (v > 0) opts.add(v);
      }
    }
    return [...opts].sort((a, b) => b - a);
  }, [applicable]);
  const cap = !useCredits || applicable <= 0 ? 0 : creditCap === "max" ? applicable : Math.min(applicable, asNumber(creditCap));
  const cashTotal = round2(Math.max(0, total - cap));

  // Memo default names the bills, like the cheque stub will.
  React.useEffect(() => {
    if (memoTouched) return;
    if (paying.length === 0) {
      setMemo("");
      return;
    }
    const nos = paying.map((r) => r.bill.billNo);
    setMemo(
      "Payment for " + nos.length + " vendor bill" + (nos.length === 1 ? "" : "s") + " (" + nos.slice(0, 6).join(", ") + (nos.length > 6 ? ", …" : "") + ")",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paying.map((r) => r.bill.id).join(","), memoTouched]);

  /* ── selection ──────────────────────────────────────────────────── */

  function toggle(b: PayableBill, on: boolean) {
    setAmounts((prev) => {
      const next = { ...prev };
      if (on) next[b.id] = b.balance.toFixed(2);
      else delete next[b.id];
      return next;
    });
  }

  const allVisibleOn = visible.length > 0 && visible.every((b) => amounts[b.id] !== undefined);
  function toggleVisible(on: boolean) {
    setAmounts((prev) => {
      const next = { ...prev };
      for (const b of visible) {
        if (on) next[b.id] = next[b.id] ?? b.balance.toFixed(2);
        else delete next[b.id];
      }
      return next;
    });
  }

  /* ── actions ────────────────────────────────────────────────────── */

  function check(): string | null {
    if (paying.length === 0) return "Select at least one bill and enter what to pay on it.";
    if (over) return "Bill " + over.bill.billNo + " has only " + money(over.bill.balance) + " outstanding.";
    if (!paymentDate) return "Enter the payment date.";
    return null;
  }

  async function savePayment() {
    setError(null);
    setDone(null);
    const problem = check();
    if (problem) return setError(problem);
    if (method === "CREDITS") return applyCredits();
    if (!source) return setError("Choose the bank account to pay from.");
    if (method === "CHECK" && !reference.trim()) return setError("Enter the cheque number.");

    setBusy("save");
    try {
      const result = await settleBills({
        paymentDate,
        bankAccountId: source.accountId,
        method,
        chequeBookId: method === "CHECK" ? source.chequeBookId : null,
        creditCap: cap,
        creditsOnly: false,
        referenceNo: reference.trim() || null,
        memo: memo.trim() || null,
        payments: paying.map((r) => ({ billId: r.bill.id, amount: r.amount })),
      });
      if (!result.ok) return setError(result.error);
      const d = result.data;
      setDone(
        (d.paymentNo ? "Payment posted: " + d.paymentNo + " for " + money(d.amount) : "Bills settled") +
          (d.creditApplied > 0 ? ", with " + money(d.creditApplied) + " of supplier credit applied" : "") +
          " across " +
          d.billCount +
          " bill" +
          (d.billCount === 1 ? "" : "s") +
          ".",
      );
      setAmounts({});
      setReferenceTouched(false);
      setMemoTouched(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The payment could not be saved.");
    } finally {
      setBusy(null);
    }
  }

  async function applyCredits() {
    setError(null);
    setDone(null);
    const problem = check();
    if (problem) return setError(problem);
    if (applicable <= 0) return setError("None of the selected vendors has supplier credit to apply.");
    setBusy("credits");
    try {
      const result = await settleBills({
        paymentDate,
        bankAccountId: source?.accountId ?? "credits",
        method: "OTHER",
        chequeBookId: null,
        creditCap: useCredits && cap > 0 ? cap : applicable,
        creditsOnly: true,
        referenceNo: null,
        memo: memo.trim() || null,
        payments: paying.map((r) => ({ billId: r.bill.id, amount: r.amount })),
      });
      if (!result.ok) return setError(result.error);
      setDone(
        "Applied " + money(result.data.creditApplied) + " of supplier credit to " + result.data.credited.length +
          " bill" + (result.data.credited.length === 1 ? "" : "s") + ".",
      );
      setAmounts({});
      setMemoTouched(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The credits could not be applied.");
    } finally {
      setBusy(null);
    }
  }

  async function printCheque() {
    setError(null);
    setDone(null);
    const problem = check();
    if (problem) return setError(problem);
    if (!source?.chequeBookId) return setError("Choose a chequebook in Bank Account to print a cheque.");

    setBusy("cheque");
    try {
      // Credits first, so each cheque is only for what is left.
      const left = new Map(paying.map((r) => [r.bill.id, r.amount]));
      if (cap > 0) {
        const credited = await settleBills({
          paymentDate,
          bankAccountId: source.accountId,
          method: "OTHER",
          chequeBookId: null,
          creditCap: cap,
          creditsOnly: true,
          referenceNo: null,
          memo: memo.trim() || null,
          payments: paying.map((r) => ({ billId: r.bill.id, amount: r.amount })),
        });
        if (!credited.ok) return setError(credited.error);
        for (const c of credited.data.credited) {
          left.set(c.billId, round2((left.get(c.billId) ?? 0) - c.amount));
        }
      }

      const byVendor = new Map<string, PayableBill[]>();
      for (const r of paying) {
        if ((left.get(r.bill.id) ?? 0) <= 0.005) continue;
        byVendor.set(r.bill.vendorId, [...(byVendor.get(r.bill.vendorId) ?? []), r.bill]);
      }
      const made: string[] = [];
      for (const [vendorId, vbills] of byVendor) {
        const res = await saveCheque(
          {
            bankAccountId: source.chequeBookId,
            chequeNumber: null,
            payeeType: "VENDOR",
            vendorId,
            employeeId: null,
            otherPayeeName: null,
            paymentDate,
            memo: memo.trim() ? memo.trim().slice(0, 200) : null,
            amountInWords: null,
            amountInWordsManual: false,
            templateId: null,
            lines: vbills.map((b) => ({
              source: "BILL" as const,
              lineDate: b.billDate,
              description: "Bill " + b.billNo,
              amount: left.get(b.id) ?? 0,
              tax: 0,
              billId: b.id,
              payrollId: null,
              accountId: null,
            })),
            duplicateAcknowledged: true,
          },
          { print: false },
        );
        if (!res.ok) {
          setError(
            (made.length ? made.length + " cheque(s) were prepared, but " : "") +
              "the cheque for " + vbills[0].vendorName + " could not be prepared: " + res.error,
          );
          router.refresh();
          return;
        }
        made.push(res.data.chequeId);
      }
      if (made.length === 1) router.push("/dashboard/cheques/" + made[0]);
      else if (made.length > 1) router.push("/dashboard/cheques");
      else {
        setDone("Supplier credit settled the selected bills in full. No cheque was needed.");
        setAmounts({});
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The cheque could not be prepared.");
    } finally {
      setBusy(null);
    }
  }

  /* ── render ─────────────────────────────────────────────────────── */

  const th = "whitespace-nowrap px-2 py-[10px] text-left text-[14px] font-semibold text-qb-ink";
  const td = "whitespace-nowrap px-2 py-[7px] text-[14px] text-qb-ink";
  const methodCards: { key: Method; label: string; icon: BillIconName; show: boolean }[] = [
    { key: "CHECK", label: "Cheque", icon: "card", show: true },
    { key: "ACH", label: "Bank Transfer", icon: "bank", show: true },
    { key: "CREDITS", label: "Credit / Apply", icon: "card", show: canCredit },
  ];

  return (
    <div className="grid items-start gap-[15px] xl:grid-cols-[minmax(0,1fr)_447px]">
      <div className="min-w-0 space-y-[17px]">
        {tiles}
        {tabs}

        <section className="rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
          <h2 className="px-4 pt-3.5 text-[25px] font-bold text-qb-ink">Pay Bills</h2>

          <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-3.5 lg:grid-cols-[1fr_0.8fr_0.7fr_1.2fr]">
            <div>
              <label className={fieldLabel} htmlFor="pay-vendor">Payment For</label>
              <select id="pay-vendor" value={vendorFilter} onChange={(e) => { setVendorFilter(e.target.value); setPage(1); }} className={control}>
                <option value="">All Vendors</option>
                {vendors.map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={fieldLabel} htmlFor="pay-status">Bill Status</label>
              <select id="pay-status" value={status} onChange={(e) => { setStatus(e.target.value as StatusFilter); setPage(1); }} className={control}>
                <option value="open">Unpaid &amp; Partially Paid</option>
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partially Paid</option>
                <option value="overdue">Overdue</option>
              </select>
            </div>
            <div>
              <label className={fieldLabel} htmlFor="pay-due">Due Date</label>
              <select id="pay-due" value={due} onChange={(e) => { setDue(e.target.value as DueFilter); setPage(1); }} className={control}>
                <option value="all">All Dates</option>
                <option value="week">Due This Week</option>
                <option value="30">Due in 30 Days</option>
                <option value="overdue">Past Due</option>
              </select>
            </div>
            <div>
              <label className={fieldLabel} htmlFor="pay-search">Search</label>
              <div className="relative">
                <BillIcon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#334155]" />
                <input
                  id="pay-search"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  placeholder="Vendor, bill #, or reference..."
                  className={cn(control, "pl-10")}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 px-4 empty:hidden">
            {error ? <QbBanner variant="err" onDismiss={() => setError(null)}>{error}</QbBanner> : null}
            {done ? <QbBanner variant="ok" onDismiss={() => setDone(null)}>{done}</QbBanner> : null}
          </div>

          <div className="px-4 pb-1 pt-1">
            <div className="overflow-x-auto rounded-[10px] border border-[#E2E8F0]">
              <table className="w-full min-w-[800px] text-[14px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <th className="w-[42px] px-2.5 py-[8px] align-middle">
                      <input
                        type="checkbox"
                        aria-label="Select all bills on this page"
                        checked={allVisibleOn}
                        onChange={(e) => toggleVisible(e.target.checked)}
                        className="h-[18px] w-[18px] accent-[#1A56DB]"
                      />
                    </th>
                    <th className={th}>Vendor</th>
                    <th className={th}>Bill No.</th>
                    <th className={th}>Bill Date</th>
                    <th className={th}>
                      <span className="inline-flex items-center gap-1">Due Date <BillIcon name="sort" size={14} /></span>
                    </th>
                    <th className={cn(th, "text-right")}>Total</th>
                    <th className={cn(th, "text-right")}>Paid</th>
                    <th className={cn(th, "text-right")}>Outstanding</th>
                    <th className={cn(th, "w-[132px] text-right")}>Payment Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-[15px] text-qb-inkMuted">
                        {bills.length === 0 ? "No bills are waiting to be paid." : "No bills match these filters."}
                      </td>
                    </tr>
                  ) : (
                    visible.map((b) => {
                      const on = amounts[b.id] !== undefined;
                      const overdue = !!b.dueDate && b.dueDate < today;
                      const tooMuch = on && asNumber(amounts[b.id]) > b.balance + 0.005;
                      return (
                        <tr key={b.id} className={cn("border-b border-[#EEF2F6] last:border-b-0", on && "bg-[#EEF4FF]")}>
                          <td className="px-3">
                            <input
                              type="checkbox"
                              aria-label={"Pay bill " + b.billNo}
                              checked={on}
                              onChange={(e) => toggle(b, e.target.checked)}
                              className="h-[18px] w-[18px] accent-[#1A56DB]"
                            />
                          </td>
                          <td className={cn(td, "max-w-[190px] truncate font-medium")} title={b.vendorName}>{b.vendorName}</td>
                          <td className={td}>
                            <a href={"/dashboard/bills/" + b.id} className="font-medium text-[#1D4ED8] hover:underline">{b.billNo}</a>
                          </td>
                          <td className={cn(td, "whitespace-nowrap")}>{niceDate(b.billDate)}</td>
                          <td className={cn(td, "whitespace-nowrap", overdue && "text-[#DC2626]")}>{niceDate(b.dueDate)}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{money(b.total)}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{money(b.paid)}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{money(b.balance)}</td>
                          <td className="px-2 py-[5px]">
                            <input
                              aria-label={"Payment amount for bill " + b.billNo}
                              inputMode="decimal"
                              value={
                                editing === b.id
                                  ? (amounts[b.id] ?? "")
                                  : money(on ? asNumber(amounts[b.id] ?? "") : 0)
                              }
                              onFocus={(e) => {
                                setEditing(b.id);
                                if (!on) toggle(b, true);
                                const el = e.currentTarget;
                                requestAnimationFrame(() => el.select());
                              }}
                              onChange={(e) => setAmounts((prev) => ({ ...prev, [b.id]: e.target.value.replace(/[$,]/g, "") }))}
                              onBlur={(e) => {
                                setEditing(null);
                                const v = round2(asNumber(e.target.value.replace(/[$,]/g, "")));
                                setAmounts((prev) => {
                                  const next = { ...prev };
                                  if (v <= 0) delete next[b.id];
                                  else next[b.id] = v.toFixed(2);
                                  return next;
                                });
                              }}
                              className={cn(
                                "h-[34px] w-full rounded-[6px] border bg-white px-2.5 text-right text-[14.5px] tabular-nums focus:outline-none",
                                tooMuch ? "border-qb-red text-qb-red" : "border-[#CBD5E1] focus:border-[#2563EB]",
                                !on && "text-qb-ink",
                              )}
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="text-[15.5px] text-qb-ink">
              {paying.length} bill{paying.length === 1 ? "" : "s"} selected
              <span className="mx-4 text-[#94A3B8]">|</span>
              Total to Pay: <span className="font-bold tabular-nums">{money(total)}</span>
            </div>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2.5 text-[15px] text-qb-ink">
                Rows per page:
                <select
                  value={perPage}
                  onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
                  className="h-[38px] rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 text-[15px]"
                >
                  {[10, 25, 50, 100].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
              <Pager page={current} pages={pages} onPage={setPage} />
            </div>
          </div>
        </section>
      </div>

      {/* ── Payment Details ────────────────────────────────────────── */}
      <aside className="rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
        <h2 className="px-4 pt-4 text-[23px] font-bold text-qb-ink">Payment Details</h2>
        <dl className="space-y-1.5 px-4 pb-3.5 pt-3 text-[15px] text-qb-ink">
          <div className="flex justify-between pl-3"><dt>Vendors Selected</dt><dd className="font-semibold">{new Set(paying.map((r) => r.bill.vendorId)).size}</dd></div>
          <div className="flex justify-between pl-3"><dt>Bills Selected</dt><dd className="font-semibold">{paying.length}</dd></div>
          <div className="flex items-baseline justify-between pl-3">
            <dt className="font-semibold">Total Payment Amount</dt>
            <dd className="text-[24px] font-bold tabular-nums text-[#1D4ED8]">{money(total)}</dd>
          </div>
          {cap > 0 ? (
            <div className="flex justify-between pl-3 text-[14px] text-qb-inkMuted">
              <dt>Paid by credit / by {method === "CHECK" ? "cheque" : "transfer"}</dt>
              <dd className="tabular-nums">{money(cap)} / {money(cashTotal)}</dd>
            </div>
          ) : null}
        </dl>

        {canCredit ? (
          <div className="border-t border-[#EEF2F6] px-4 py-3.5">
            <h3 className="text-[18px] font-bold text-qb-ink">Apply Vendor Credits</h3>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-[15px] text-qb-ink">
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={useCredits}
                  onChange={(e) => setUseCredits(e.target.checked)}
                  disabled={creditPool <= 0}
                  className="h-[18px] w-[18px] accent-[#1A56DB]"
                />
                Use available credits
              </label>
              <span>Available: <span className="tabular-nums">{money(creditPool)}</span></span>
            </div>
            <div className="mt-3 grid grid-cols-[1fr_225px] items-center gap-3">
              <label htmlFor="pay-credit-cap" className="pl-1.5 text-[15px] text-qb-ink">Apply Credit Amount</label>
              <select
                id="pay-credit-cap"
                value={creditCap}
                disabled={!useCredits || applicable <= 0}
                onChange={(e) => setCreditCap(e.target.value)}
                className={control}
              >
                <option value="max">{money(applicable)}</option>
                {capOptions.slice(1).map((v) => (
                  <option key={v} value={v.toFixed(2)}>{money(v)}</option>
                ))}
              </select>
            </div>
          </div>
        ) : null}

        <div className="border-t border-[#EEF2F6] px-4 py-3.5">
          <h3 className="text-[18px] font-bold text-qb-ink">Payment Method</h3>
          <div className="mt-2.5 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
            {methodCards.filter((m) => m.show).map((m) => (
              <button
                key={m.key}
                type="button"
                role="radio"
                aria-checked={method === m.key}
                onClick={() => {
                  setMethod(m.key);
                  setReferenceTouched(false);
                  if (m.key === "CHECK" && !source?.chequeBookId && firstChequeBook) setPayFromKey(firstChequeBook.key);
                }}
                className={cn(
                  "flex h-[62px] flex-col items-center justify-center gap-1 rounded-[9px] border text-[15px] transition-colors",
                  method === m.key
                    ? "border-[#2563EB] bg-[#EEF4FF] font-medium text-[#1D4ED8] shadow-[0_0_0_1px_#2563EB]"
                    : "border-[#D5DDE8] bg-white text-qb-ink hover:bg-[#F8FAFC]",
                )}
              >
                <BillIcon name={m.icon} size={22} />
                {m.label}
              </button>
            ))}
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-3">
            <div>
              <label className={fieldLabel} htmlFor="pay-date">Payment Date <span className="text-qb-red">*</span></label>
              <input id="pay-date" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className={control} />
            </div>
            <div>
              <label className={fieldLabel} htmlFor="pay-bank">Bank Account <span className="text-qb-red">*</span></label>
              <select
                id="pay-bank"
                aria-label="Bank Account"
                value={payFromKey}
                disabled={method === "CREDITS"}
                onChange={(e) => { setPayFromKey(e.target.value); setReferenceTouched(false); }}
                className={control}
              >
                {payFrom.length === 0 ? <option value="">No bank accounts</option> : null}
                {payFrom.map((p) => (
                  <option key={p.key} value={p.key} disabled={method === "CHECK" && !p.chequeBookId && payFrom.some((x) => x.chequeBookId)}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={fieldLabel} htmlFor="pay-ref">
                {method === "CHECK" ? (
                  <>Cheque No. <span className="text-qb-red">*</span></>
                ) : method === "ACH" ? (
                  "Reference No."
                ) : (
                  "Reference No."
                )}
              </label>
              <input
                id="pay-ref"
                value={reference}
                disabled={method === "CREDITS"}
                onChange={(e) => { setReferenceTouched(true); setReference(e.target.value); }}
                maxLength={40}
                className={control}
              />
            </div>
            <div className="row-span-2">
              <label className={fieldLabel} htmlFor="pay-memo">Memo (optional)</label>
              <textarea
                id="pay-memo"
                value={memo}
                onChange={(e) => { setMemoTouched(true); setMemo(e.target.value); }}
                maxLength={500}
                rows={3}
                className={cn(control, "h-[82px] resize-y py-2 leading-5")}
              />
            </div>
          </div>
        </div>

        <div className="flex gap-2 border-t border-[#EEF2F6] px-3 py-4 [&>button]:min-w-0 [&>button]:gap-1.5 [&>button]:px-2 [&>button]:text-[14px] [&_svg]:shrink-0">
          <button type="button" className={cn(btnPrimary, "flex-[1.15]")} disabled={busy !== null} onClick={() => void savePayment()}>
            <BillIcon name="save" size={16} />
            {busy === "save" ? "Saving…" : "Save Payment"}
          </button>
          {canCheque ? (
            <button type="button" className={cn(btnPlain, "flex-1")} disabled={busy !== null || method === "CREDITS"} onClick={() => void printCheque()}>
              <BillIcon name="printer" size={16} />
              {busy === "cheque" ? "Preparing…" : "Print Cheque"}
            </button>
          ) : null}
          {canCredit ? (
            <button type="button" className={cn(btnPlain, "flex-1")} disabled={busy !== null} onClick={() => void applyCredits()}>
              <BillIcon name="check" size={16} />
              {busy === "credits" ? "Applying…" : "Apply Credits"}
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
