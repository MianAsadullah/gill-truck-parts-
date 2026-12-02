"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ActivityRow, ActivityType, VendorActivityData } from "@/lib/vendor-bills";
import { recordPayablesExport, updateVendorPaymentSettings } from "@/server/actions/bills";
import { round2, sumMoney } from "@/lib/money";
import { cn } from "@/lib/cn";
import { QbBanner } from "@/components/qb/Ui";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";
import {
  BillsTabs,
  BillsTitle,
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
 * Vendor Activity, the fourth tab: one supplier's whole history with us,
 * with a running balance, the way their statement to us should read.
 */

const PAGE = 10;

const TYPE_STYLE: Record<ActivityType, { icon: BillIconName; pill: string }> = {
  Bill: { icon: "doc", pill: "bg-[#E8F0FE] text-[#1D4ED8]" },
  Payment: { icon: "card", pill: "bg-[#DCFCE7] text-[#15803D]" },
  Receipt: { icon: "box", pill: "bg-[#E0EDFF] text-[#1D4ED8]" },
  Credit: { icon: "tag", pill: "bg-[#F1E8FF] text-[#7E22CE]" },
  "Purchase Order": { icon: "cart", pill: "bg-[#FFF1E0] text-[#C2410C]" },
};

type Method = "CHECK" | "ACH" | "CREDIT_CARD" | "CASH" | "OTHER";
const METHOD_OPTIONS: { value: Method; label: string }[] = [
  { value: "CHECK", label: "Cheque" },
  { value: "ACH", label: "Bank Transfer" },
  { value: "CREDIT_CARD", label: "Credit Card" },
  { value: "CASH", label: "Cash" },
  { value: "OTHER", label: "Other" },
];

export function VendorActivity({
  data,
  vendors,
  locations,
  terms,
  company,
  currency,
  preferredLabel,
  preferredHint,
  initialType,
  canEnter,
  canPay,
  canCredit,
  canExport,
  today,
}: {
  data: VendorActivityData | null;
  vendors: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  terms: { id: string; name: string }[];
  company: string;
  currency: string;
  preferredLabel: string;
  preferredHint?: string;
  initialType: ActivityType | "";
  canEnter: boolean;
  canPay: boolean;
  canCredit: boolean;
  canExport: boolean;
  today: string;
}) {
  const router = useRouter();
  const vendorId = data?.vendor.id ?? null;

  const [range, setRange] = React.useState<RangeKey>(initialType ? "all" : "last4m");
  const [type, setType] = React.useState<ActivityType | "">(initialType);
  const [locationId, setLocationId] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [asc, setAsc] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [picker, setPicker] = React.useState(false);
  const [pickerQuery, setPickerQuery] = React.useState("");

  const rows = data?.rows ?? [];
  const statuses = React.useMemo(() => [...new Set(rows.map((r) => r.status))].sort(), [rows]);
  const locationName = React.useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);
  const defaultLocation = locations[0]?.name ?? "—";

  const { from, to } = rangeBounds(range, today);
  const inPeriod = rows.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  const pos = new Map(rows.map((r, i) => [r.key, i]));
  const filtered = inPeriod
    .filter(
      (r) =>
        (!type || r.type === type) &&
        (!locationId || r.locationId === locationId) &&
        (!status || r.status === status),
    )
    .sort((a, b) => {
      // Oldest first; within a day, the loader's order (it lists newest first).
      const c = a.date < b.date ? -1 : a.date > b.date ? 1 : (pos.get(b.key) ?? 0) - (pos.get(a.key) ?? 0);
      return asc ? c : -c;
    });

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PAGE, current * PAGE);
  const totalDebit = sumMoney(filtered.map((r) => r.debit));
  const totalCredit = sumMoney(filtered.map((r) => r.credit));

  // Balance owed when the period opened: the running balance of the last row before it.
  const before = from ? rows.find((r) => r.date < from) : undefined;
  const opening = before ? before.balance : 0;
  const currentBalance = data?.tiles.outstanding ?? 0;
  const limit = data?.vendor.creditLimit ?? null;
  const available = limit === null ? null : round2(limit - currentBalance);

  function reset() {
    setRange("last4m");
    setType("");
    setLocationId("");
    setStatus("");
    setPage(1);
  }

  async function exportCsv(all: boolean) {
    if (!data) return;
    setError(null);
    const list = all ? rows : filtered;
    const res = await recordPayablesExport({
      what: "vendor activity for " + data.vendor.companyName,
      rows: list.length,
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    downloadCsv(
      data.vendor.companyName.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() + "-activity.csv",
      ["Date", "Type", "Ref. No.", "Description", "Location", "Debit (" + currency + ")", "Credit (" + currency + ")", "Running Balance (" + currency + ")", "Status"],
      list.map((r) => [
        r.date,
        r.type,
        r.refNo,
        r.description,
        r.locationId ? (locationName.get(r.locationId) ?? "") : defaultLocation,
        r.debit ? r.debit.toFixed(2) : "",
        r.credit ? r.credit.toFixed(2) : "",
        r.balance.toFixed(2),
        r.status,
      ]),
    );
  }

  const q = pickerQuery.trim().toLowerCase();
  const pickerList = vendors.filter((v) => !q || v.name.toLowerCase().includes(q)).slice(0, 60);

  const th = "px-2.5 py-[10px] text-left text-[14.5px] font-semibold text-qb-ink whitespace-nowrap";
  const td = "px-2.5 py-[6px] text-[14.5px] text-qb-ink";

  const actions = (
    <>
      {canEnter ? (
        <Link href={"/dashboard/bills/new" + (vendorId ? "?vendor=" + vendorId : "")} className={cn(btnPrimary, "px-4")}>
          <BillIcon name="plus" size={18} />
          New Bill
        </Link>
      ) : null}
      {canPay ? (
        <Link href={"/dashboard/bills?filter=unpaid" + (vendorId ? "&vendor=" + vendorId : "")} className={cn(btnPlain, "px-3.5")}>
          <BillIcon name="card" size={18} />
          Record Payment
        </Link>
      ) : null}
      {canCredit ? (
        <Link href={"/dashboard/vendor-credits/new" + (vendorId ? "?vendor=" + vendorId : "")} className={cn(btnPlain, "px-3.5")}>
          <BillIcon name="tag" size={18} />
          Create Credit
        </Link>
      ) : null}
      {canExport && data ? (
        <Menu
          label="Export"
          className={cn(btnPlain, "px-3.5")}
          items={[
            { label: "Transactions shown (CSV)", onSelect: () => void exportCsv(false), icon: "download" },
            { label: "Full history (CSV)", onSelect: () => void exportCsv(true), icon: "download" },
          ]}
        >
          <BillIcon name="download" size={18} />
          Export
          <BillIcon name="chevronDown" size={16} />
        </Menu>
      ) : null}
      <button type="button" className={cn(btnPlain, "px-3.5")} onClick={() => window.print()} disabled={!data}>
        <BillIcon name="printer" size={18} />
        Print Statement
      </button>
    </>
  );

  return (
    <div className="space-y-[14px]">
      <BillsTitle
        subtitle="Manage vendor bills, payments, credits and transaction history"
        company={company}
        actions={actions}
      />
      <div>
        <BillsTabs active="activity" canEnter={canEnter} canPay={canPay} vendorId={vendorId} />

        <div className="space-y-2 pt-3 empty:hidden">
          {error ? <QbBanner variant="err" onDismiss={() => setError(null)}>{error}</QbBanner> : null}
          {notice ? <QbBanner variant="ok" onDismiss={() => setNotice(null)}>{notice}</QbBanner> : null}
        </div>

        {/* ── vendor card ─────────────────────────────────────────── */}
        <section className="mt-[14px] grid gap-4 rounded-[12px] border border-[#E2E8F0] bg-white p-3.5 shadow-[0_1px_3px_rgba(16,24,40,0.06)] xl:grid-cols-[372px_minmax(0,1fr)]">
          <div className="relative xl:border-r xl:border-[#E2E8F0] xl:pr-4">
            {data ? (
              <>
                <div className="flex items-start gap-4">
                  <span className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-[#EAF1FF] text-[#2563EB]">
                    <BillIcon name="truck" size={40} />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setPicker((p) => !p)}
                      aria-expanded={picker}
                      aria-label="Change vendor"
                      className="flex max-w-full items-start gap-1.5 text-left text-[22px] font-bold leading-7 text-qb-ink hover:text-[#1D4ED8]"
                    >
                      <span className="line-clamp-2">{data.vendor.companyName}</span>
                      <BillIcon name="chevronDown" size={18} className="mt-[6px] shrink-0" />
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[15.5px] text-qb-ink">
                      <span>Vendor ID: {data.vendor.vendorNo}</span>
                      <span
                        className={cn(
                          "rounded-full px-3 py-[2px] text-[14.5px] font-semibold",
                          data.vendor.isActive ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#E5E7EB] text-[#4B5563]",
                        )}
                      >
                        {data.vendor.isActive ? "Active" : "Inactive"}
                      </span>
                    </div>
                  </div>
                </div>
                <ul className="mt-3 space-y-[5px] pl-1 text-[15.5px] text-qb-ink">
                  <li className="flex items-center gap-3"><BillIcon name="person" size={18} className="shrink-0" />{data.vendor.contactName ?? "—"}</li>
                  {data.vendor.phone ? <li className="flex items-center gap-3"><BillIcon name="phone" size={18} className="shrink-0" />{data.vendor.phone}</li> : null}
                  {data.vendor.email ? (
                    <li className="flex items-center gap-3"><BillIcon name="mail" size={18} className="shrink-0" /><a href={"mailto:" + data.vendor.email} className="truncate hover:underline">{data.vendor.email}</a></li>
                  ) : null}
                  {data.vendor.address ? <li className="flex items-center gap-3"><BillIcon name="pin" size={18} className="shrink-0" />{data.vendor.address}</li> : null}
                </ul>
              </>
            ) : (
              <div className="py-6">
                <h2 className="text-[20px] font-bold text-qb-ink">Choose a vendor</h2>
                <p className="mt-1 text-[15px] text-qb-inkMuted">Pick a supplier to see their bills, payments, credits and running balance.</p>
                <button type="button" className={cn(btnPrimary, "mt-3")} onClick={() => setPicker(true)}>
                  <BillIcon name="search" size={18} />
                  Find vendor
                </button>
              </div>
            )}

            {picker ? (
              <div className="absolute left-0 top-[46px] z-40 w-[360px] rounded-[10px] border border-qb-line bg-white p-2 shadow-qb-dropdown">
                <input
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && setPicker(false)}
                  placeholder="Search vendors"
                  aria-label="Search vendors"
                  className={control}
                />
                <div className="mt-1.5 max-h-[300px] overflow-y-auto">
                  {pickerList.length === 0 ? <div className="px-3 py-2 text-[14px] text-qb-inkMuted">No vendors match.</div> : null}
                  {pickerList.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setPicker(false);
                        router.push("/dashboard/bills/activity?vendor=" + v.id);
                      }}
                      className={cn(
                        "block w-full rounded-[7px] px-3 py-2 text-left text-[14.5px] hover:bg-qb-menuHover",
                        v.id === vendorId ? "font-semibold text-[#1D4ED8]" : "text-qb-ink",
                      )}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="min-w-0 space-y-3">
            <div className="grid grid-cols-2 gap-3 2xl:grid-cols-[1fr_1fr_1fr_1.15fr]">
              <Tile tone="bg-[#EEF4FF] border-[#DCE7FB]" iconTone="bg-[#E0EBFF] text-[#2563EB]" icon="doc" label="Bills" count={data?.tiles.bills.count ?? 0} amount={data?.tiles.bills.amount ?? 0} />
              <Tile tone="bg-[#EEFAF2] border-[#CFEFDB]" iconTone="bg-[#DDF5E6] text-[#16A34A]" icon="card" label="Payments" count={data?.tiles.payments.count ?? 0} amount={data?.tiles.payments.amount ?? 0} />
              <Tile tone="bg-[#F8F3FF] border-[#E9DDFB]" iconTone="bg-[#EFE5FF] text-[#9333EA]" icon="tag" label="Credits" count={data?.tiles.credits.count ?? 0} amount={data?.tiles.credits.amount ?? 0} />
              <div className="flex min-h-[100px] items-center gap-3 rounded-[12px] border border-[#FBD5D5] bg-[#FFF1F1] px-4">
                <BillIcon name="scale" size={40} className="shrink-0 text-[#DC2626]" />
                <div className="min-w-0">
                  <div className="truncate text-[15.5px] font-semibold text-[#DC2626]">Outstanding Balance</div>
                  <div className="truncate text-[27px] font-bold leading-tight tabular-nums text-[#DC2626]">{money(currentBalance)}</div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] rounded-[12px] border border-[#E2E8F0] bg-white py-3 2xl:grid-cols-6">
              <Stat strong label="Opening Balance" value={money(opening)} hint={from ? "Owed on " + niceDate(from) : "Since the first transaction"} />
              <Stat strong label="Current Balance" value={money(currentBalance)} />
              <Stat label="Credit Limit" value={limit === null ? "None set" : money(limit)} onEdit={canPay && data ? () => setEditing(true) : undefined} />
              <Stat
                strong
                label="Available Credit"
                value={available === null ? "—" : money(available)}
                valueClass={available !== null && available < 0 ? "text-[#DC2626]" : "text-[#16A34A]"}
              />
              <Stat label="Payment Terms" value={data?.vendor.termsName ?? "—"} onEdit={canPay && data ? () => setEditing(true) : undefined} />
              <Stat label="Preferred Payment" value={preferredLabel} hint={preferredHint} onEdit={canPay && data ? () => setEditing(true) : undefined} />
            </div>
          </div>
        </section>

        {/* ── Transaction History ─────────────────────────────────── */}
        <section className="mt-[14px] rounded-[12px] border border-[#E2E8F0] bg-white px-3.5 pb-2 pt-3.5 shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="pl-1 text-[22px] font-bold text-qb-ink">Transaction History</h2>
            <div className="qb-no-print flex flex-wrap items-center gap-3">
              <DateRangeSelect
                ariaLabel="Date range"
                today={today}
                className="w-[290px]"
                value={range}
                onChange={(v) => { setRange(v); setPage(1); }}
                options={["last4m", "thisMonth", "lastMonth", "last90", "thisYear", "all"]}
              />
              <div className="w-[200px]">
                <select aria-label="Transaction type" value={type} onChange={(e) => { setType(e.target.value as ActivityType | ""); setPage(1); }} className={control}>
                  <option value="">All Transaction Types</option>
                  {(["Bill", "Payment", "Credit", "Receipt", "Purchase Order"] as const).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="w-[188px]">
                <select aria-label="Location" value={locationId} onChange={(e) => { setLocationId(e.target.value); setPage(1); }} className={control}>
                  <option value="">All Locations</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="w-[188px]">
                <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={control}>
                  <option value="">All Statuses</option>
                  {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <button type="button" className={cn(btnPlain, "px-5")} onClick={reset}>Reset</button>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto rounded-[10px] border border-[#E2E8F0]">
            <table className="w-full min-w-[1000px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                  <th className={th}>
                    <button type="button" onClick={() => setAsc((a) => !a)} className="inline-flex items-center gap-1.5 font-semibold" aria-label="Sort by date">
                      Date <BillIcon name={asc ? "chevronUp" : "sort"} size={14} />
                    </button>
                  </th>
                  <th className={th}>Type</th>
                  <th className={th}>Ref. No.</th>
                  <th className={th}>Description</th>
                  <th className={th}>Location</th>
                  <th className={cn(th, "text-right")}>Debit ({currency})</th>
                  <th className={cn(th, "text-right")}>Credit ({currency})</th>
                  <th className={cn(th, "text-right")}>Running Balance ({currency})</th>
                  <th className={cn(th, "text-center")}>Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-[15px] text-qb-inkMuted">
                      {!data ? "Choose a vendor to see their activity." : rows.length === 0 ? "Nothing recorded with this vendor yet." : "No transactions match these filters."}
                    </td>
                  </tr>
                ) : (
                  visible.map((r) => <Row key={r.key} r={r} td={td} location={r.locationId ? (locationName.get(r.locationId) ?? "—") : defaultLocation} />)
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3.5">
            <div className="text-[15.5px] text-qb-ink">
              Showing {filtered.length === 0 ? 0 : (current - 1) * PAGE + 1} – {Math.min(current * PAGE, filtered.length)} of {filtered.length} transaction{filtered.length === 1 ? "" : "s"}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[17px] font-bold text-qb-ink">Totals (Period):</span>
              <span className="rounded-[8px] bg-[#E8F0FE] px-6 py-[7px] text-[19px] font-bold tabular-nums text-qb-ink">{money(totalDebit)}</span>
              <span className="rounded-[8px] bg-[#E3F8EA] px-6 py-[7px] text-[19px] font-bold tabular-nums text-[#15803D]">{money(totalCredit)}</span>
            </div>
            <Pager page={current} pages={pages} onPage={setPage} />
          </div>
        </section>
      </div>

      {editing && data ? (
        <SettingsDialog
          data={data}
          terms={terms}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setNotice("Payment settings for " + data.vendor.companyName + " saved.");
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function Tile({
  tone,
  iconTone,
  icon,
  label,
  count,
  amount,
}: {
  tone: string;
  iconTone: string;
  icon: BillIconName;
  label: string;
  count: number;
  amount: number;
}) {
  return (
    <div className={cn("flex min-h-[100px] items-center gap-4 rounded-[12px] border px-5", tone)}>
      <span className={cn("flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-[12px]", iconTone)}>
        <BillIcon name={icon} size={30} />
      </span>
      <span className="min-w-0">
        <span className="block text-[16px] font-semibold text-qb-ink">{label}</span>
        <span className="block text-[27px] font-bold leading-tight text-qb-ink">{count}</span>
        <span className="block text-[16px] tabular-nums text-qb-ink">{money(amount)}</span>
      </span>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  valueClass,
  strong = false,
  onEdit,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
  strong?: boolean;
  onEdit?: () => void;
}) {
  const body = (
    <>
      <span className="block truncate text-[14.5px] text-qb-ink">{label}</span>
      <span
        className={cn(
          "block truncate text-[18px] tabular-nums text-qb-ink",
          strong ? "font-bold" : "font-normal",
          valueClass,
        )}
      >
        {value}
      </span>
    </>
  );
  return onEdit ? (
    <button
      type="button"
      onClick={onEdit}
      title={(hint ? hint + ". " : "") + "Click to edit " + label.toLowerCase()}
      className="min-w-0 px-3 py-1 text-left hover:bg-[#F8FAFC]"
    >
      {body}
    </button>
  ) : (
    <div className="min-w-0 px-3 py-1" title={hint}>
      {body}
    </div>
  );
}

function Row({ r, td, location }: { r: ActivityRow; td: string; location: string }) {
  const style = TYPE_STYLE[r.type];
  return (
    <tr className="border-b border-[#EEF2F6] last:border-b-0 hover:bg-[#F8FAFC]">
      <td className={cn(td, "whitespace-nowrap")}>{niceDate(r.date, true)}</td>
      <td className={td}>
        <span className={cn("inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2 text-[14px] font-medium", style.pill)}>
          <BillIcon name={style.icon} size={16} />
          {r.type}
        </span>
      </td>
      <td className={cn(td, "whitespace-nowrap")}>
        {r.href ? (
          <Link href={r.href} className="font-medium text-[#1D4ED8] hover:underline">{r.refNo}</Link>
        ) : (
          <span className="font-medium text-[#1D4ED8]">{r.refNo}</span>
        )}
      </td>
      <td className={cn(td, "max-w-[225px] truncate")} title={r.description}>{r.description}</td>
      <td className={cn(td, "whitespace-nowrap")}>{location}</td>
      <td className={cn(td, "text-right tabular-nums")}>{r.debit ? money(r.debit) : "—"}</td>
      <td className={cn(td, "text-right tabular-nums")}>{r.credit ? money(r.credit) : "—"}</td>
      <td className={cn(td, "text-right tabular-nums")}>{money(r.balance)}</td>
      <td className={cn(td, "text-center")}><StatusPill status={r.status} tone="openRed" /></td>
    </tr>
  );
}

function SettingsDialog({
  data,
  terms,
  onClose,
  onSaved,
}: {
  data: VendorActivityData;
  terms: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [limit, setLimit] = React.useState(data.vendor.creditLimit === null ? "" : data.vendor.creditLimit.toFixed(2));
  const [termsId, setTermsId] = React.useState(data.vendor.termsId ?? "");
  const [method, setMethod] = React.useState<Method | "">(
    (data.vendor.preferredPaymentMethod as Method | null) && METHOD_OPTIONS.some((m) => m.value === data.vendor.preferredPaymentMethod)
      ? (data.vendor.preferredPaymentMethod as Method)
      : "",
  );
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function save() {
    setError(null);
    const raw = limit.replace(/[$,\s]/g, "");
    const n = raw === "" ? null : Number(raw);
    if (n !== null && (!Number.isFinite(n) || n < 0)) {
      setError("A credit limit is zero or more. Leave it blank for no limit.");
      return;
    }
    setBusy(true);
    try {
      const res = await updateVendorPaymentSettings({
        vendorId: data.vendor.id,
        creditLimit: n,
        preferredPaymentMethod: method || null,
        termsId: termsId || null,
      });
      if (!res.ok) setError(res.error);
      else onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,23,42,0.4)] p-4" role="dialog" aria-modal="true" aria-labelledby="vps-title" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="w-full max-w-[440px] rounded-[12px] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#EEF2F6] px-5 py-3.5">
          <h2 id="vps-title" className="text-[19px] font-bold text-qb-ink">Payment settings · {data.vendor.companyName}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-[6px] hover:bg-[#F1F5F9]">
            <BillIcon name="x" size={16} />
          </button>
        </div>
        <div className="space-y-3.5 px-5 py-4">
          {error ? <QbBanner variant="err">{error}</QbBanner> : null}
          <div>
            <label className={fieldLabel} htmlFor="vps-limit">Credit Limit</label>
            <input id="vps-limit" autoFocus inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="No limit" className={control} />
            <p className="mt-1 text-[13px] text-qb-inkMuted">How much this supplier lets us owe them. Blank means no limit.</p>
          </div>
          <div>
            <label className={fieldLabel} htmlFor="vps-terms">Payment Terms</label>
            <select id="vps-terms" value={termsId} onChange={(e) => setTermsId(e.target.value)} className={control}>
              <option value="">None</option>
              {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label className={fieldLabel} htmlFor="vps-method">Preferred Payment</label>
            <select id="vps-method" value={method} onChange={(e) => setMethod(e.target.value as Method | "")} className={control}>
              <option value="">Not set</option>
              {METHOD_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
        </div>
        <div className="flex justify-end gap-2.5 border-t border-[#EEF2F6] px-5 py-3.5">
          <button type="button" className={btnPlain} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
