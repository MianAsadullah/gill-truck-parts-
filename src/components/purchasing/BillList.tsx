"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { BillListKpis, BillListRow } from "@/lib/vendor-bills";
import { deleteBillDraft, recordPayablesExport } from "@/server/actions/bills";
import { round2, sumMoney } from "@/lib/money";
import { cn } from "@/lib/cn";
import { QbBanner } from "@/components/qb/Ui";
import { BillIcon } from "@/components/purchasing/bill-icons";
import {
  CountTile,
  StatusPill,
  btnPlain,
  btnPrimary,
  control,
  fieldLabel,
  money,
  niceDate,
  rangeBounds,
  type RangeKey,
} from "@/components/purchasing/bills-kit";
import { DateRangeSelect, Menu, Pager, downloadCsv } from "@/components/purchasing/bills-ui";

/**
 * Bill List, the third tab of Vendor Bills & Payments: every bill, filtered
 * and sorted in the browser so the clerk can narrow it as fast as they type.
 */

export type StatusFilter = "all" | "unpaid" | "Draft" | "Open" | "Partially Paid" | "Overdue" | "Paid" | "Voided";
type SortKey = "billNo" | "vendorName" | "billDate" | "dueDate";

const PAGE = 10;

export function BillList({
  rows,
  kpis,
  locations,
  initialStatus,
  initialRange,
  initialVendorId,
  canEnter,
  canPay,
  canExport,
  currency,
  today,
}: {
  rows: BillListRow[];
  kpis: BillListKpis;
  locations: { id: string; name: string }[];
  initialStatus: StatusFilter;
  initialRange: RangeKey;
  initialVendorId: string | null;
  canEnter: boolean;
  canPay: boolean;
  canExport: boolean;
  currency: string;
  today: string;
}) {
  const router = useRouter();

  const [search, setSearch] = React.useState("");
  const [vendorId, setVendorId] = React.useState(initialVendorId ?? "");
  const [range, setRange] = React.useState<RangeKey>(initialRange);
  const [status, setStatus] = React.useState<StatusFilter>(initialStatus);
  const [locationId, setLocationId] = React.useState("");
  const [method, setMethod] = React.useState("");
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 1 | -1 }>({ key: "billDate", dir: -1 });
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const vendors = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.vendorId, r.vendorName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const methods = React.useMemo(
    () => [...new Set(rows.map((r) => r.paymentMethod).filter((m) => m !== "—"))].sort(),
    [rows],
  );
  const locationName = React.useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);

  const { from, to } = rangeBounds(range, today);
  const q = search.trim().toLowerCase();
  const filtered = rows
    .filter((r) => {
      if (vendorId && r.vendorId !== vendorId) return false;
      if (from && r.billDate < from) return false;
      if (to && r.billDate > to) return false;
      if (status === "unpaid") {
        if (!(r.status === "Open" || r.status === "Partially Paid" || r.status === "Overdue")) return false;
      } else if (status !== "all" && r.status !== status) return false;
      if (locationId && r.locationId !== locationId) return false;
      if (method === "none" ? r.paymentMethod !== "—" : method && r.paymentMethod !== method) return false;
      if (
        q &&
        !(
          r.billNo.toLowerCase().includes(q) ||
          r.vendorName.toLowerCase().includes(q) ||
          (r.poNumber ?? "").toLowerCase().includes(q) ||
          (r.receiptNo ?? "").toLowerCase().includes(q)
        )
      )
        return false;
      return true;
    })
    .sort((a, b) => {
      const av = (a[sort.key] ?? "") as string;
      const bv = (b[sort.key] ?? "") as string;
      const c = sort.key === "billNo" || sort.key === "vendorName" ? av.localeCompare(bv, undefined, { numeric: true }) : av < bv ? -1 : av > bv ? 1 : 0;
      return c * sort.dir;
    });

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PAGE, current * PAGE);

  const live = filtered.filter((r) => r.status !== "Voided");
  const totals = {
    total: sumMoney(live.map((r) => r.total)),
    paid: sumMoney(live.map((r) => r.paid)),
    balance: round2(sumMoney(live.filter((r) => r.status !== "Draft").map((r) => r.balance))),
  };

  function reset() {
    setSearch("");
    setVendorId("");
    setRange("thisMonth");
    setStatus("all");
    setLocationId("");
    setMethod("");
    setPage(1);
  }

  function sortBy(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "billDate" || key === "dueDate" ? -1 : 1 }));
  }

  const payable = rows.filter(
    (r) => selected.has(r.id) && (r.status === "Open" || r.status === "Partially Paid" || r.status === "Overdue"),
  );

  async function exportCsv() {
    setError(null);
    const res = await recordPayablesExport({ what: "the bill list", rows: filtered.length });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    downloadCsv(
      "bills-" + new Date().toISOString().slice(0, 10) + ".csv",
      ["Bill #", "Vendor", "PO #", "Receipt #", "Bill Date", "Due Date", "Status", "Total (" + currency + ")", "Paid (" + currency + ")", "Balance (" + currency + ")", "Payment Method", "Location"],
      filtered.map((r) => [
        r.billNo,
        r.vendorName,
        r.poNumber ?? "",
        r.receiptNo ?? "",
        r.billDate,
        r.dueDate ?? "",
        r.status,
        r.total.toFixed(2),
        r.paid.toFixed(2),
        r.balance.toFixed(2),
        r.paymentMethod === "—" ? "" : r.paymentMethod,
        r.locationId ? (locationName.get(r.locationId) ?? "") : "",
      ]),
    );
  }

  async function removeDraft(r: BillListRow) {
    setError(null);
    setNotice(null);
    if (!window.confirm("Delete draft " + r.billNo + "? Nothing was posted from it, so nothing else changes.")) return;
    const res = await deleteBillDraft({ id: r.id });
    if (!res.ok) setError(res.error);
    else {
      setNotice("Draft " + res.data.billNo + " deleted.");
      router.refresh();
    }
  }

  const allOn = visible.length > 0 && visible.every((r) => selected.has(r.id));
  const th = "px-2.5 py-[10px] text-left text-[14.5px] font-semibold text-qb-ink whitespace-nowrap";
  const td = "whitespace-nowrap px-2.5 py-[7px] text-[14.5px] text-qb-ink";
  const SortHead = ({ k, children }: { k: SortKey; children: React.ReactNode }) => (
    <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1.5 font-semibold" aria-label={"Sort by " + String(children)}>
      {children}
      <BillIcon name={sort.key === k ? (sort.dir === 1 ? "chevronUp" : "chevronDown") : "sort"} size={14} />
    </button>
  );

  return (
    <section className="rounded-b-[12px] rounded-tr-[12px] border border-t-0 border-[#E2E8F0] bg-white px-3.5 pb-2 pt-3.5 shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
      <div className="grid grid-cols-2 gap-[14px] xl:grid-cols-4">
        <CountTile big round tone="blueSoft" icon="doc" label="All Bills" count={kpis.all.count} amount={kpis.all.amount} href="/dashboard/bills?status=all&range=all" />
        <CountTile big round tone="blueSoft" icon="doc" label="Unpaid Bills" count={kpis.unpaid.count} amount={kpis.unpaid.amount} href="/dashboard/bills?status=unpaid" />
        <CountTile big round tone="red" icon="alert" label="Overdue Bills" count={kpis.overdue.count} amount={kpis.overdue.amount} href="/dashboard/bills?status=overdue" />
        <CountTile big round tone="greenSoft" icon="checkCircle" label="Paid This Month" count={kpis.paidThisMonth.count} amount={kpis.paidThisMonth.amount} href="/dashboard/bills?status=paid" />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[280px] flex-1">
          <BillIcon name="search" size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#334155]" />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by vendor, bill #, PO #, or description..."
            aria-label="Search bills"
            className={cn(control, "h-[42px] pl-11 text-[15.5px]")}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5 xl:ml-6">
          {canEnter ? (
            <Link href="/dashboard/bills/new" className={cn(btnPrimary, "h-[42px] px-5")}>
              <BillIcon name="plus" size={19} />
              New Bill
            </Link>
          ) : null}
          {canPay ? (
            <button
              type="button"
              className={cn(btnPlain, "h-[42px] text-[#1D4ED8]")}
              disabled={payable.length === 0}
              title={payable.length === 0 ? "Tick unpaid bills to pay them together" : undefined}
              onClick={() => router.push("/dashboard/bills?filter=unpaid&bills=" + payable.map((r) => r.id).join(","))}
            >
              <BillIcon name="card" size={19} />
              Pay Selected
            </button>
          ) : null}
          {canExport ? (
            <button type="button" className={cn(btnPlain, "h-[42px]")} onClick={() => void exportCsv()}>
              <BillIcon name="download" size={19} />
              Export
            </button>
          ) : null}
          <button type="button" className={cn(btnPlain, "h-[42px]")} onClick={() => window.print()}>
            <BillIcon name="printer" size={19} />
            Print
          </button>
        </div>
      </div>

      <div className="qb-no-print mt-3 grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-[1fr_1.2fr_0.9fr_0.9fr_0.9fr_auto] lg:items-end">
        <div>
          <label className={fieldLabel} htmlFor="bl-vendor">Vendor</label>
          <select id="bl-vendor" value={vendorId} onChange={(e) => { setVendorId(e.target.value); setPage(1); }} className={control}>
            <option value="">All Vendors</option>
            {vendors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div>
          <label className={fieldLabel}>Date Range</label>
          <DateRangeSelect
            ariaLabel="Date range"
            today={today}
            value={range}
            onChange={(v) => { setRange(v); setPage(1); }}
            options={["thisMonth", "lastMonth", "last30", "last90", "thisYear", "all"]}
          />
        </div>
        <div>
          <label className={fieldLabel} htmlFor="bl-status">Status</label>
          <select id="bl-status" value={status} onChange={(e) => { setStatus(e.target.value as StatusFilter); setPage(1); }} className={control}>
            <option value="all">All Statuses</option>
            <option value="unpaid">Unpaid (all)</option>
            <option value="Draft">Draft</option>
            <option value="Open">Open</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Overdue">Overdue</option>
            <option value="Paid">Paid</option>
            <option value="Voided">Voided</option>
          </select>
        </div>
        <div>
          <label className={fieldLabel} htmlFor="bl-location">Location</label>
          <select id="bl-location" value={locationId} onChange={(e) => { setLocationId(e.target.value); setPage(1); }} className={control}>
            <option value="">All Locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div>
          <label className={fieldLabel} htmlFor="bl-method">Payment Method</label>
          <select id="bl-method" value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }} className={control}>
            <option value="">All Methods</option>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
            <option value="none">Not paid yet</option>
          </select>
        </div>
        <button type="button" className={cn(btnPlain, "px-5")} onClick={reset}>Reset</button>
      </div>

      <div className="space-y-2 pt-3 empty:hidden">
        {error ? <QbBanner variant="err" onDismiss={() => setError(null)}>{error}</QbBanner> : null}
        {notice ? <QbBanner variant="ok" onDismiss={() => setNotice(null)}>{notice}</QbBanner> : null}
      </div>

      <div className="mt-3 overflow-x-auto rounded-[10px] border border-[#E2E8F0]">
        <table className="w-full min-w-[1000px] text-[14.5px]">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
              <th className="w-[42px] px-2.5 py-[10px]">
                <input
                  type="checkbox"
                  aria-label="Select all bills on this page"
                  checked={allOn}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      for (const r of visible) {
                        if (e.target.checked) next.add(r.id);
                        else next.delete(r.id);
                      }
                      return next;
                    })
                  }
                  className="h-[18px] w-[18px] accent-[#1A56DB]"
                />
              </th>
              <th className={th}><SortHead k="billNo">Bill #</SortHead></th>
              <th className={th}><SortHead k="vendorName">Vendor</SortHead></th>
              <th className={th}>PO #</th>
              <th className={th}><SortHead k="billDate">Bill Date</SortHead></th>
              <th className={th}><SortHead k="dueDate">Due Date</SortHead></th>
              <th className={cn(th, "text-center")}>Status</th>
              <th className={cn(th, "text-right")}>Total ({currency})</th>
              <th className={cn(th, "text-right")}>Paid ({currency})</th>
              <th className={cn(th, "text-right")}>Balance ({currency})</th>
              <th className={th}>Payment Method</th>
              <th className={cn(th, "text-center")}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={12} className="px-4 py-10 text-center text-[15px] text-qb-inkMuted">
                  {rows.length === 0 ? "No bills entered yet." : "No bills match these filters."}
                  {rows.length > 0 && range !== "all" ? (
                    <button type="button" className="ml-2 font-semibold text-[#1D4ED8] hover:underline" onClick={() => setRange("all")}>
                      Show all dates
                    </button>
                  ) : null}
                </td>
              </tr>
            ) : (
              visible.map((r) => {
                const href = r.status === "Draft" ? "/dashboard/bills/new?draft=" + r.id : "/dashboard/bills/" + r.id;
                const open = r.status === "Open" || r.status === "Partially Paid" || r.status === "Overdue";
                return (
                  <tr key={r.id} className="border-b border-[#EEF2F6] last:border-b-0 hover:bg-[#F8FAFC]">
                    <td className="px-2.5">
                      <input
                        type="checkbox"
                        aria-label={"Select bill " + r.billNo}
                        checked={selected.has(r.id)}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                            return next;
                          })
                        }
                        className="h-[18px] w-[18px] accent-[#1A56DB]"
                      />
                    </td>
                    <td className={cn(td, "whitespace-nowrap")}>
                      <Link href={href} className="font-bold text-[#1D4ED8] hover:underline">{r.billNo}</Link>
                      {r.attachments > 0 ? (
                        <BillIcon name="clip" size={14} className="ml-1.5 inline text-qb-inkMuted" />
                      ) : null}
                    </td>
                    <td className={cn(td, "max-w-[172px] truncate")}>
                      <Link href={"/dashboard/bills/activity?vendor=" + r.vendorId} className="hover:underline">{r.vendorName}</Link>
                    </td>
                    <td className={td} title={r.receiptNo ? "Receipt " + r.receiptNo : undefined}>{r.poNumber ?? "—"}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{niceDate(r.billDate, true)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{niceDate(r.dueDate, true)}</td>
                    <td className={cn(td, "text-center")}><StatusPill status={r.status} /></td>
                    <td className={cn(td, "text-right tabular-nums")}>{money(r.total)}</td>
                    <td className={cn(td, "text-right tabular-nums")}>{money(r.paid)}</td>
                    <td className={cn(td, "text-right tabular-nums")}>{money(r.status === "Voided" ? 0 : r.balance)}</td>
                    <td className={td}>{r.paymentMethod}</td>
                    <td className="px-2 text-center">
                      <Menu
                        label={"Actions for bill " + r.billNo}
                        className="inline-flex h-8 w-9 items-center justify-center rounded-[6px] text-qb-ink hover:bg-[#EEF2F6]"
                        items={[
                          { label: r.status === "Draft" ? "Edit draft" : "View bill", href, icon: r.status === "Draft" ? "pencil" : "doc" },
                          ...(open && canPay
                            ? [{ label: "Pay bill", href: "/dashboard/bills?filter=unpaid&bills=" + r.id, icon: "card" as const }]
                            : []),
                          { label: "Vendor activity", href: "/dashboard/bills/activity?vendor=" + r.vendorId, icon: "clock" },
                          ...(r.status === "Draft" && canEnter
                            ? [{ label: "Delete draft", onSelect: () => void removeDraft(r), icon: "trash" as const, danger: true }]
                            : []),
                        ]}
                      >
                        <BillIcon name="dots" size={20} />
                      </Menu>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3.5">
        <div className="text-[15.5px] text-qb-ink">
          Showing {filtered.length === 0 ? 0 : (current - 1) * PAGE + 1} – {Math.min(current * PAGE, filtered.length)} of {filtered.length} bill
          {filtered.length === 1 ? "" : "s"}
        </div>
        <div className="flex flex-wrap items-center gap-8 text-[16px] font-bold text-qb-ink">
          <span>Total: <span className="tabular-nums">{money(totals.total)}</span></span>
          <span>Paid: <span className="tabular-nums">{money(totals.paid)}</span></span>
          <span>Balance: <span className="tabular-nums">{money(totals.balance)}</span></span>
        </div>
        <Pager page={current} pages={pages} onPage={setPage} />
      </div>
    </section>
  );
}
