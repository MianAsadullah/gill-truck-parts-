# Gill Truck Parts — Enterprise Management System

Inventory, counter sales, purchasing and accounting for a heavy-duty truck
parts business, built as a QuickBooks Desktop Enterprise look-alike.

Next.js 15 (App Router) · TypeScript · Tailwind CSS · Prisma · PostgreSQL

---

## What actually runs today

Every screen below has been exercised end to end against a live PostgreSQL
database and a real browser — **96 automated checks across two suites**, plus
a ledger-integrity script that re-derives the arithmetic independently of the
application. See [Verification](#verification).

### Modules

| Module | Routes | What it does |
| --- | --- | --- |
| **Sign in** | `/login` | Session cookies, bcrypt, audit-logged including failures |
| **Home** | `/dashboard` | QuickBooks workflow diagram, balances, reminders — permission-gated |
| **Counter POS / Invoicing** | `/dashboard/invoices`, `/new`, `/[id]`, `/[id]/print` | Parts + manual labor lines, live totals, item/customer lookup, minimum-price enforcement, manager override, printable invoice |
| **Receive Payments** | `/dashboard/payments/new` | Auto-apply oldest-first, partial payments, unapplied credits |
| **Item List & Inventory** | `/dashboard/items`, `/new`, `/[id]`, `/adjust` | Product master with OEM cross-references, reorder report, physical-count adjustment posting to shrinkage |
| **Customers** | `/dashboard/customers` | Balances, credit limits, vehicles, over-limit flags |
| **Vendors** | `/dashboard/vendors` | Balances, terms, PO/bill/part counts |
| **Purchase Orders** | `/dashboard/purchase-orders`, `/new`, `/[id]` | Raise, issue, close short, cancel; quantity-on-order tracking |
| **Receiving** | `/dashboard/purchase-orders/[id]/receive` | Partial receipts, per-line landed cost, **live weighted-average cost preview**, posts DR Inventory / CR A/P |
| **Enter Bill** | `/dashboard/bills/new` | Bills against item receipts (no double posting), stock received on the bill, and expense lines in one grid; per-line tax (HST is claimed to 1350 as an input tax credit, other codes are added to cost); drafts that post nothing; PDF/image attachments; Save, Pay Bill or Print Cheque straight from the form |
| **Bill List** | `/dashboard/bills`, `/[id]` | Every bill with search, vendor / date / status / location / payment-method filters, sortable columns, CSV export and print |
| **Pay Bills** | `/dashboard/bills?filter=unpaid` | Multi-vendor payment run by cheque or bank transfer, supplier credits applied first, one payment per vendor; the cheque number comes from the chequebook and is used up |
| **Vendor Activity** | `/dashboard/bills/activity?vendor=` | One supplier's bills, payments, credits, receipts and POs with a running balance; credit limit, terms and preferred payment editable in place |
| **Returns / Credit Memos** | `/dashboard/credit-memos`, `/new`, `/[id]` | Return a part (restocked or scrapped, per line), credit at the price it was sold for, apply the credit against open invoices, void with full reversal |
| **Core Deposits** | `/dashboard/cores` | Register of refundable deposits on rebuildable units — billed automatically when the part is sold, credited when the old core comes back, written off when it does not |
| **Warranty Claims** | `/dashboard/warranty`, `/new`, `/[id]` | Raised from the invoice line that sold the part; approving for credit raises and posts the credit memo in one step; the supplier side is tracked as an expectation |
| **Supplier Credits** | `/dashboard/vendor-credits`, `/new`, `/[id]` | Parts back to a supplier, billing corrections, warranty recoveries; applied against open bills |
| **Record Deposits** | `/dashboard/deposits` | Batch the day's takings out of Undeposited Funds into the one line the bank statement will show |
| **Cheque alignment** | `/dashboard/settings#cheque-stock`, `/dashboard/cheques/alignment` | Edit stock layout and print offsets in millimetres with a live sheet thumbnail, plus a printable test page with a millimetre rule for calibrating against blank stock |
| **Print Cheque** | `/dashboard/cheques`, `/new`, `/[id]`, `/[id]/print` | Vendor / employee / other payments on a three-step wizard with a live cheque preview; stub lines pulled from bills, payroll or typed by hand; amount auto-spelled; prints to cheque stock with the signature line blank |
| **Accounting** | `/dashboard/accounting/accounts`, `/general-ledger`, `/trial-balance`, `/ar-aging`, `/ap-aging` | Chart of accounts, GL detail with running balance, trial balance, both agings |
| **Reconcile** | `/dashboard/accounting/reconcile`, `/[id]` | Prove a chequebook against its statement: a two-column worksheet over every movement of the bank's GL account, a difference that must reach zero before it can be filed, and bank charges or interest recorded from the statement |
| **Close Books** | `/dashboard/accounting/close-books` | A closing date enforced at the one routine every posting goes through, a readiness panel saying whether the bank is proved that far, and an append-only history where reopening is flagged and logged |
| **General Journal** | `/dashboard/accounting/journal` | Hand-written entries for depreciation, accruals and corrections — refused on the derived control accounts, never edited or deleted, only reversed |
| **Chart of Accounts** | `/dashboard/accounting/accounts` | Add, rename, deactivate and delete accounts, with the number, type and kind locked the moment anything posts to them — and system accounts protected by derivation from the posting engine rather than by a flag |
| **Financial Statements** | `/dashboard/reports/profit-loss`, `/dashboard/reports/balance-sheet` | Income statement for any period with gross margin, and a balance sheet that balances — carrying the nominal result no year-end entry ever closed out |
| **Customer Statements** | `/dashboard/statements` | The month's statement run, built by replaying the A/R control account per customer so any date is exact — proved against 1200 before it offers to print, one sheet per account |
| **Credit Refunds** | from a credit memo | Pays an unapplied credit back as a real cheque — numbered, printable, voidable, reconcilable — with the A/R line carrying the customer so it reaches their statement |
| **Fixed Assets** | `/dashboard/accounting/assets` | A register that computes the monthly depreciation instead of someone remembering it — with the final-month true-up, a run that cannot double-charge a month, and disposals that remove both balances |
| **Reports** | `/dashboard/reports`, `/sales-summary`, `/inventory-valuation`, `/sales-tax` | Sales by item with margin, valuation reconciled to the GL, tax liability broken down by authority and reconciled to the sales-tax accounts |
| **Audit Trail** | `/dashboard/audit` | Filterable append-only log plus a price-override register by approver |
| **Preferences** | `/dashboard/settings` | Company details, users (create / edit / deactivate / reset credentials), terms, tax codes and their jurisdictions, and cheque alignment — all editable and audit-logged; the permission matrix stays read-only |
| **APIs** | `/api/items/search`, `/api/customers/search`, `/api/customers/[id]/open-invoices` | Cost-firewalled lookup endpoints |

### Known limitations

- **Payroll calculation is out of scope.** `PayrollEntry` holds what is
  owed to an employee and is accrued by the seed (DR Wages / CR Accrued
  Payroll) so a cheque can settle it. Gross-to-net, tax tables and filings
  are not modelled; a real deployment would feed these rows from its own
  payroll provider.
- **Input tax on a direct expense line is not recoverable.** Tax typed on a
  manual cheque line is booked to the same expense account as the amount,
  which is correct for US sales tax. A jurisdiction with recoverable input
  tax (Canadian ITCs, EU VAT) needs one extra branch in
  `buildChequeJournalLines`, which is commented where it would go.
- **The e2e suites are plain scripts, not a test project.** They live in
  `tests/e2e/` and run in order against a live seeded database. Promoting
  them to `@playwright/test` with per-test fixtures is the natural next
  step. (The unit gap is closed: `money.ts`, `pricing.ts` and `ledger.ts`
  now have 143 unit checks of their own.)
- **Two permissions still enforce nothing.** They are granted by role and
  described in the catalogue, and no code reads them — which is how the
  General Journal and Close the Books were found, so the list is kept
  honest rather than quietly tidied away:

  | Permission | Held by | What is missing |
  | --- | --- | --- |
  | `pricing.edit_price_levels` | manager, admin | Price levels (RETAIL / FLEET / WHOLESALE / DEALER) are seeded and cannot be edited |
  | `reports.export` | manager, accountant, admin | Nothing exports. There is an `EXPORT` audit action waiting for it |

- **The seed owns no fixed assets.** 1500 Shop Equipment and 1510 Delivery
  Vehicles exist and are both empty, so the fixed asset register is empty on
  a fresh install. Seeding a hoist and a delivery van, with their cost posted
  as an opening balance the way opening inventory already is, would fix it —
  but it moves the balance sheet and trial balance that eighteen suites
  assert against, so it belongs in a change of its own.
- **There is no Transfer Funds screen.** Moving money between the operating
  and payroll chequebooks is done with a journal entry, which works and is
  warned about on screen, but leaves a line on the bank reconciliation with
  no document behind it. A dedicated screen posting a paired
  cheque-and-deposit is the tidier answer.

## Getting started

```bash
npm install
```

```bash
cp .env.example .env
```

Point `DATABASE_URL` and `DIRECT_URL` at a PostgreSQL 14+ database (both at
the same URL locally — see `.env.example`), set `SESSION_SECRET` to at least
32 random characters, then apply the migrations:

```bash
npm run db:deploy
```

(`npm run db:push` still works and is faster, but it applies a schema without
recording that it did. Anything that will be deployed should use migrations —
see **Deploying to Vercel**. A database already built with `db:push` needs
`npx prisma migrate resolve --applied 0_init` once before `db:deploy` will
work on it.)

```bash
npm run db:seed
```

```bash
npm run dev
```

> **If a Prisma command fails with `CLI.UNKNOWN_COMMAND`, read this.**
>
> This project pins **Prisma 6** (`prisma` and `@prisma/client` at `^6.1.0`).
>
> ```
> ✘ [CLI.UNKNOWN_COMMAND] No command registered for `push`, did you mean `update`?
> ```
>
> means a **different Prisma** ran — almost always a global **Prisma 8**.
> It happens because `npm run` puts `./node_modules/.bin` at the front of
> `PATH`, but when no `prisma` binary is there, the shell keeps walking
> `PATH` and finds the global one. So `npm run db:push` is *not* by itself a
> guarantee: the local install has to exist.
>
> The usual cause is simply that `npm install` has not been run in this
> directory. `npm run check:toolchain` now diagnoses it, and runs
> automatically before every `db:*` script.
>
> Verify what you have:
>
> ```bash
> node_modules/.bin/prisma --version
> ```
>
> **Prisma 8 is not a drop-in upgrade.** Its CLI is a different product (the
> Prisma Developer Platform). Verified against `prisma@8.0.0-rc.33`:
>
> | Prisma 6 (this project) | Prisma 8 |
> | --- | --- |
> | `prisma db push` | `prisma db update` |
> | `prisma generate` | `prisma contract emit` |
> | `prisma migrate dev` | `prisma migration` / `prisma db migrate` |
> | `prisma db pull` | `prisma contract infer` |
> | schema (`schema.prisma`) | *contract* |
> | `DATABASE_URL` from env | addressed with `--db <url>` |
>
> Porting this codebase to v8 would also mean changing the `@prisma/client`
> runtime API, not just the CLI calls. Nothing here has been tested against
> it, so the pin stays at 6.

### Demo logins

All five accounts use the password `parts123`. The roles exist to make the
permission boundaries visible — sign in as `counter` and then as `mgr` on the
same invoice to see the difference.

| User | Role | Sees cost? | Override code |
| --- | --- | --- | --- |
| `admin` | Administrator | yes | `9999` |
| `mgr` | Store Manager | yes, and may approve overrides | `4821` |
| `counter` | Counter Sales | **no** | — |
| `acct` | Accountant | yes | — |
| `purch` | Purchasing Agent | yes | — |

---

## The two rules the system is built around

### 1. Counter staff never see cost

This is enforced in four places, not one:

1. **Permission** — `inventory.view_cost` is absent from the `COUNTER_SALES`
   role (`src/lib/permissions.ts`).
2. **Serialization** — `toProductDTO()` (`src/lib/product-dto.ts`) is the only
   sanctioned way to send a `Product` to a browser. For an unprivileged
   caller the cost keys are *absent from the object*, not null or zero.
3. **Query** — `PRODUCT_SAFE_SELECT` keeps cost columns out of the SQL
   entirely where a result is known to be client-bound.
4. **Rendering** — cost columns are not rendered, and the numbers behind them
   do not exist client-side, so forcing the flag in devtools yields blank
   cells rather than leaked figures.

Point 2 is the one that matters most. React Server Components serialize props
as JSON into the HTML stream, so "we just don't display it" is **not** a
control — the number would sit in the page source. The firewall has to remove
the field, and that is what the DTO layer does.

The automated suite asserts this at the API level, with a counter session
cookie, against the literal seeded cost value.

### 2. Nothing sells below its minimum price without a logged approval

`Product.minimumPrice` is the floor. When a line falls under it:

- the clerk sees the shortfall per unit, the percentage and the total
  concession in dollars, live, as they type
- saving is blocked and the manager-approval dialog opens
- the manager's code is verified **server-side** against a bcrypt hash
- the approver's role must still carry `pricing.approve_override` — a
  demoted manager's old code stops working
- the discount is checked against that role's `maxDiscountPct` ceiling, so a
  25%-limited manager cannot authorize a 60% giveaway
- an immutable `PriceOverride` row and a sensitive `AuditLog` entry are
  written **inside the same transaction as the invoice**, so there is no state
  where the sale exists without its approval record
- a *rejected* code is also logged, and the client detaches the failed
  override so the line does not falsely appear approved

The client-side check is a courtesy. `assertLinePricing` on the server is the
control, and it runs inside the invoice transaction — a hand-rolled POST that
skips the UI hits exactly the same wall.

---

## Architecture

```
prisma/
  schema.prisma          RBAC, inventory, sales, purchasing, GL, tax, audit
  seed.ts                roles, permissions, COA, 28 parts with OEM cross-refs
scripts/
  verify-integrity.mts   trial balance + ledger/stock/audit reconciliation
tests/e2e/
  01 … 18                 eighteen ordered suites, 691 checks (see tests/e2e/README.md)
src/
  app/
    layout.tsx           fixed desktop shell
    globals.css          the QuickBooks design system (see below)
    login/               sign-in window
    dashboard/
      layout.tsx         header + sidebar, navigation filtered by permission
      page.tsx           home workflow diagram
      invoices/          list, new, [id], [id]/print
      [...slug]/         not-found window for unknown addresses
    api/                 item and customer lookup
  components/
    qb/                  Ui, Modal, MenuBar, IconBar, StatusBar, Workflow
    invoices/            InvoiceForm, ItemLookupModal, CustomerLookupModal, PriceOverrideModal
  lib/
    permissions.ts       the RBAC matrix — single source of truth
    auth.ts              sessions, password + override-code verification
    product-dto.ts       the cost firewall
    pricing.ts           price resolution and the minimum-price gate (isomorphic)
    ledger.ts            double-entry posting; refuses to write an unbalanced entry
    money.ts             exact money arithmetic
    sequence.ts          gap-free, race-safe document numbering
    audit.ts             append-only audit writes
  server/actions/        invoices.ts, auth.ts
```

### Money

Every monetary column is `Decimal(14,4)`. No floats anywhere in the database.
In JavaScript, `extend(qty, rate)` multiplies in integer mills and rounds once,
half-up — matching QuickBooks, and matching what a customer gets when they
check the math by hand at the counter.

### Double-entry

`postJournalEntry()` refuses to write an entry whose debits and credits differ
by a cent, and it must be called inside a transaction. An invoice posts:

```
DR  Accounts Receivable      total
  CR  Parts Sales                  parts revenue
  CR  Service & Labor Income       labor revenue
  CR  Sales Tax Payable            tax
DR  Cost of Goods Sold       cost of stocked parts
  CR  Inventory Asset              same
```

The COGS pair is omitted entirely for a labor-only ticket, so a service
invoice never touches inventory accounts. Voids post a mirror-image reversal
rather than deleting history.

### Parts vs. labor on one invoice

A line with a `productId` is a part: it snapshots cost, writes an
`InventoryMovement`, decrements `quantityOnHand` and is bound by the price
floor. A line with `isManual: true` and no `productId` is labor or a
misc. charge: free-form description and rate, no stock effect, no floor,
posted to Service Income. Both live in the same grid, which is how a repair
ticket actually reads.

### Inventory

`quantityOnHand` is never the only record. Every change writes a signed
`InventoryMovement` with a `balanceAfter` snapshot in the same transaction, so
stock is always reconstructable and a discrepancy is traceable to a document.

### Part-number lookup

Counter staff search by whatever they have: our SKU, the OEM number off the
old part, an interchange number, a barcode, or a few words of description.
`ProductCrossReference.normalized` stores an uppercased alphanumeric form so
`RE-50749`, `re 50749` and `RE50749` all find the same part through an indexed
lookup. Results are ranked the way a counter conversation goes — exact
barcode, exact SKU, cross-reference, prefix, then description.

---

## Design system

The product presents as **Xalovo ERP** — a modern ERP surface over
QuickBooks Desktop's information architecture. The workflow, menu structure
and transaction density staff rely on are unchanged; the visual layer is
current.

Two product names appear and they are not interchangeable
(`src/lib/branding.ts`):

- **Xalovo ERP** — the software. Header wordmark, browser title, sign-in.
- **Gill Truck Parts** — whose books these are, from `CompanySettings`.
  The header's company switcher, and every document a customer receives.

Rebranding the product therefore never touches a printed invoice, and
onboarding a second company never touches the chrome.

### Where the design lives

Almost all of it is in two files, which is what makes it consistent:

| File | Holds |
| --- | --- |
| `tailwind.config.ts` | colour, type scale, radii, shadow, gradients |
| `src/app/globals.css` | the `.qb-*` component layer |

The `qb.*` token namespace was kept from the original build on purpose.
About fifty components reference those names, so restyling is a matter of
redefining values rather than editing markup — and the end-to-end suites
keep the class hooks they select on.

### The language

- **Header** — 57px across the full width, a navy-to-blue gradient. The
  Xalovo ERP wordmark, the company whose books are open, global search
  (Ctrl + K) that jumps to a page or searches customers, invoices, items,
  POs and vendors, a bell listing what is overdue, keyboard-shortcut help,
  and the signed-in user.
- **Sidebar** — deep navy (`#0A1E40`), 203px, beneath the header. Dashboard,
  Customers, Vendors and Settings are single links; Inventory, Sales,
  Purchases, Core & Warranty, Reports and Accounting are groups that open in
  place. The group holding the current page opens itself with a solid blue
  header, and the page is a brighter blue pill inside it. Every link is
  filtered by permission on the server. Sizes and colours were measured from
  the approved mockup at 1672px wide.
- **Document window** — a white card with a vivid blue gradient header band
  (`#2563EB → #1E40AF`), an icon tile, and white pill buttons for the
  document's own actions (`variant="onTitle"`).
- **Data grid** — solid blue header, 42px rows, hairline dividers, hover
  tint. Money is right-aligned tabular figures. Nested tables inside a card
  that already has a heading use `.qb-grid-sub`, a subdued grey header — a
  second blue band inside a panel reads as a second document.
- **Totals** — `.qb-total-row` (blue) and `.qb-balance-row` (green) so the
  two numbers people actually look for are findable at a glance.
- **Controls** — 36px, 8px radius, blue focus ring. Grid cells stay
  borderless until hovered, which is what keeps inline editing fast.

### Density

This is roomier than the Win32 original: 12.5px type instead of 11px, 42px
rows instead of 20px. That was the explicit direction, and it costs about
eight rows of a long list per screen. The information density is unchanged —
no column was dropped — but a counter terminal at 1024x768 now scrolls
sooner. If that proves a problem in the shop, the row height and type scale
are two values in `tailwind.config.ts`.

One thing to know if you edit a grid: `table-layout` is `fixed`, so the
explicit `width` on each `<th>` is honoured exactly. Those widths are sized
for the current type and padding. Changing either means rescaling them, or
columns silently truncate.

## Sales tax across jurisdictions

A single rate answers "how much tax did we charge". It cannot answer
"how much do we owe California and how much do we owe Fresno County",
which is the only question that matters when the return is due, because
each authority is filed with and paid to a different body.

So a tax code carries **jurisdictions** (`TaxComponent`): the seeded
8.25% Fresno code is 6.00% CDTFA — State, 0.25% Fresno County and 2.00%
FCTA district, each with its own liability account (2210 / 2220 / 2230).
Preferences edits them, and **refuses a slice that breaks the sum** —
jurisdictions that do not add up to the code's own rate would mean every
invoice charged one number and remitted another.

### The rounding problem

Rounding each slice on its own does not reliably add up to the tax on
the invoice. The parts are allocated by **largest remainder** in integer
cents instead (`src/lib/tax-split.ts`): each gets its floor, and the
leftover cents go to the slices with the biggest fractional parts,
largest rate first as a tiebreak. The parts always sum to the whole, and
the authority owed most carries the odd cent. 23 unit checks hold that
property across awkward bases, three-way splits and negative (credit)
totals.

### One definition, not three

Every path that posts tax — an invoice, a credit memo, a warranty credit
— resolves its jurisdictions through `componentsOf()` and splits through
`splitTax()`. That is deliberate, and it was learned the hard way: the
warranty path originally built its own credit memo and posted tax to the
catch-all 2200 account while the sale it reversed had credited the state,
county and district separately. Nothing on screen looked wrong. The
reconciliation script caught it as a 12.47 drift between what the
documents said each authority was owed and what the ledger carried, and
`verify` now also names any posted document that charged tax without
being split.

Each document keeps its own `DocumentTaxLine` snapshot, so the return is
read from what was actually charged rather than recomputed from today's
rates — and a void deletes those rows, which is itself a checked
invariant.

## The closing date, and why it is not a preference

Every other control in this system protects a figure while it is being
entered. This one protects figures that have **already left the
building**. Once a quarter's sales-tax return is filed and a bank
statement proved, a back-dated invoice does not just change a report — it
makes a return that was correct when filed *wrong*, and a reconciliation
that was proved *unprovable*. Neither failure announces itself; both
surface months later, when someone else is looking.

So: **nothing may be posted on or before the closing date.**

### On or before, not before

A closing date of 31 March shuts March, *including the 31st* — which is
what "closed through March" means to a bookkeeper. Off by one day and the
last day of every month stays quietly postable, which is exactly the day
a back-dated document would be aimed at. The `period` unit suite is 37
checks and almost all of them are that boundary: the closing date itself,
the day after, times of day on either side, and 29 February in a leap
year.

### Enforced in one place

The check lives in `postJournalEntry`, the single routine every posting in
the system passes through — the same place the double-entry balance
invariant lives, for the same reason. One check covers invoices, bills,
cheques, credit memos, deposits, warranty credits, supplier credits and
stock adjustments, and no module added later can forget to ask. **A
control enforced in each screen is a control that holds until someone
adds a screen.**

There is deliberately **no bypass flag**. One was written and then
removed: the seed writes its opening entry directly rather than through
that routine, so nothing needed it, and a documented bypass with no caller
is an invitation. The only way into a closed period is to reopen it.

### Closing and reopening are not the same act

They are the same database write and completely different things, so they
are separate actions:

- **Closing** moves the date forward. Routine, monthly, takes an optional
  note. A date in the **future** is refused — it would shut periods nobody
  has worked yet and stop the shop invoicing, in a way that reads as the
  software being broken rather than as a setting. Moving the date
  *backwards* is refused here and pointed at Reopen.
- **Reopening** moves it back, which can invalidate a filed return and a
  proved reconciliation. It demands a reason of at least ten characters
  and is logged as **sensitive**, because whoever has to work out later
  why a quarter's figures moved needs to find it in the compliance
  register with a name against it.

The history is append-only, and each row records the date it replaced — so
"who reopened March, and why" is answerable. A single mutable date on a
settings row could never answer that, which is why there is a table.

### What the screen says before the button

It reports, per chequebook, whether the statement is proved as far as the
date about to be closed. Closing a month whose bank has not been
reconciled locks the period *before* the one control capable of finding a
missing cheque has been run over it. It says so plainly — and says it will
not stop you, because sometimes a month must close before the statement
arrives.

A void is unaffected by all of this: every void path already posts its
reversal dated **today**, so voiding a closed-period document puts the
reversal in the open month and leaves the closed month intact. That is
the correct treatment, and it was already true before the closing date
existed.

## The fixed asset register, and the cent that would not divide

The chart-of-accounts work added 1520 Accumulated Depreciation and 6600
Depreciation Expense. The General Journal could post an entry between them.
Neither could say what the entry should **be** — so the figure came out of
somebody's head or a spreadsheet, every month, for the life of every asset.
This is the thing that computes it.

### Entering an asset posts nothing

Equipment is bought with a cheque coded to 1500, and that was the posting.
Recording the asset here is what makes the monthly charge computable;
posting an acquisition as well would put the cost on the books twice.

That makes the register a **subledger** of the asset accounts, in the same
relationship invoices have to A/R — so the screen reconciles itself against
the ledger before anyone trusts it.

But unlike A/R, the asset accounts are deliberately **not** closed to the
General Journal, and a difference is a warning rather than a refusal. A shop
legitimately buys equipment with a cheque coded straight to 1500; an asset
bought and never entered in the register is an omission to **surface**, not
a posting to forbid. The integrity script reports that difference as a NOTE
with its figure and does not fail the run.

### The cent that would not divide

Monthly depreciation is (cost − salvage) ÷ life, and that almost never
divides into whole cents. **10,000.00 over 36 months is 277.777… a month.**
Post 277.78 thirty-six times and the asset has depreciated 10,000.08 —
eight cents more than it ever cost, leaving a credit balance sitting on an
asset account while the trial balance balances perfectly.

So the schedule is built in integer cents and the **final period takes the
remainder**: thirty-five months of 277.78 and a last month of 277.70. Same
largest-remainder discipline as the sales-tax split, for the same reason —
the total is the fact and the instalments are derived from it. The entry
form previews both figures before anything is saved, because "what will this
charge every month for the next three years" is the number nobody checks
until it has been wrong for a year.

### The convention, stated rather than assumed

A **full month in the month the asset was placed in service**: a hoist
bought on 20 March depreciates for the whole of March. It is the usual
small-business convention and the easiest to explain to whoever asks why the
first month looks like all the others. Mid-month and actual-days conventions
are equally defensible and would be a different function, not a flag on this
one.

### The run catches up, and cannot double-charge

The monthly run brings every active asset current rather than advancing one
month, because a register whose figures are only right if nobody ever missed
a month is a register that will be wrong. An asset entered three months late
is caught up in one posting.

Running the same month twice charges nothing the second time, and that is
enforced by the **database**: `@@unique([assetId, periodKey])` on
`DepreciationPosting`. Doubling a month's depreciation is the kind of
mistake that leaves the trial balance balanced and the books wrong, so it is
refused by an index rather than by this code remembering to look — the same
reasoning as `ReconciliationItem.journalLineId` being unique across every
reconciliation.

One journal entry covers the whole run, aggregated by account pair. Forty
assets would otherwise produce an eighty-line entry every month that nobody
reads, and the per-asset detail is what the register is for.

### Disposal removes two balances, not one

Selling an asset is not an entry about cash. The cost and the accumulated
depreciation have both been sitting on the books for years and they **both**
come off; whatever is left against the proceeds is the gain or loss. Writing
it as "credit the asset, debit the bank" loses the accumulated depreciation
and overstates the loss by everything already expensed.

The suite pins the difference: a hoist that cost 10,000 with 277.78 already
expensed has a book value of 9,722.22, so selling it for 9,000 is a
**722.22 loss** — not the 1,000 a naive entry would show.

Gains and losses go to **two** accounts (4960 and 6950) rather than one
signed account, because a year with a 9,000 gain and an 8,500 loss is not
the same story as a year with a 500 gain, and a netted line cannot tell them
apart.

### Where the register does not reach

The seeded chart has 1500 Shop Equipment and 1510 Delivery Vehicles and
**nothing in either of them** — the demo shop owns no equipment, which the
register makes glaring. Seeding a hoist and a delivery van (with their cost
posted as an opening balance, the way opening inventory already is) would
make the register meaningful on a fresh install. It is not done here because
it changes the balance sheet and the trial balance that eighteen suites
assert against, and that is a change worth making deliberately rather than
as a side effect of this module.

## Refunding a credit, and why it is a cheque

`sales.refund_credit` was granted to the accountant and the admin in the
first commit. `CreditMemo.refundedAt` and a `REFUNDED` status have been in
the schema the whole time. Nothing ever set either.

A credit could be applied against an invoice and nothing else, so a
customer with a credit balance and no further purchases coming had no way
to get their money back. The statements module made that gap impossible to
ignore, because it prints the balance and tells the customer it will be
"refunded on request".

### It is a cheque, not a two-line posting

The refund debits 1200 Accounts Receivable and credits the bank, which a
journal entry could do in two lines. It is a cheque instead, for the same
reason every other disbursement here is one: a cheque takes a number from
the chequebook sequence under a row lock, prints on cheque stock, posts
when printed, can be voided, and lands on the bank reconciliation with a
document behind it. A bare posting to the bank would be an unlabelled
amount on the worksheet — exactly what the General Journal warns about.

So a refund is a `CREDIT_REFUND` cheque line: the third of the three line
sources that **settle an existing document** rather than record a new cost.
`BILL` clears a payable, `PAYROLL` clears accrued pay, `CREDIT_REFUND`
clears a credit on a customer's account. All three debit a control account,
which is why none of them can be an ordinary expense line — the cheque
form's account picker deliberately excludes A/P, A/R and Inventory, so
there is no way to do this by hand.

### Printing is what pays the customer

Raising a refund creates a **draft** cheque and settles nothing. The credit
stays OPEN, because printing is what posts a cheque in this system and is
therefore the moment the credit stops sitting on the customer's account.
Marking the memo REFUNDED when the draft was raised would claim the
customer had been paid while the cheque was still in a drawer.

Voiding the cheque puts the credit straight back — to OPEN, or to APPLIED
if part of it had already gone against invoices. The money never left, so
it is still owed to them, and a credit left REFUNDED after a void would
leave the customer out of pocket with nothing on their statement to show
it.

### There is no amount field

A refund returns exactly the unapplied part of the credit. Letting someone
type a figure is how a cheque and a credit come to disagree, so the dialog
names the amount and offers no way to change it. If the customer is still
buying, the credit should be applied to an invoice instead.

### The A/R line has to carry the customer

This is the part that connects to everything built before it. The posting
debits 1200, and an A/R line with no customer against it is money the
control account holds that **no statement will ever show** — the shop would
chase a total it could not break down.

`buildChequeJournalLines` aggregates debits by account so the entry reads
as a summary, which means the party has to be tracked separately or the
A/R line comes out with the cheque's `vendorId` (null for a refund) and the
attribution is silently lost. The builder now refuses outright to construct
a `CREDIT_REFUND` line without a customer.

That refusal immediately caught a bug of mine. The **void** path rebuilds
the original posting to reverse it, and I had not passed the customer
through — so every refund void rolled back silently, leaving the cheque
PRINTED with nothing explaining why. A guard that fails loudly on the way
in is worth more than one that only documents an intention.

### Who may do it

`sales.refund_credit` is the accountant and the admin. The **store manager
cannot**, though they can approve a credit and void one — paying money out
to a customer is a different job from agreeing that a return was genuine,
and this is not a seniority question. The refund path is also deliberately
not reachable from the ordinary cheque form: that form is behind
`banking.write_cheque`, and the two permissions are not the same.

Every refund is logged as **sensitive** — money leaving the business to a
customer, on one person's authority, against a credit that may be months
old.

## Customer statements, and the column that cannot answer the question

The A/R aging report answers *who owes us*. A statement answers the other
half: it is the document the customer receives, and in a shop with fleet
accounts on terms it is how the money actually arrives.

### `Invoice.balanceDue` cannot produce a statement

The obvious source for "what does this customer owe" is the `balanceDue`
column, and it is wrong for any date but today. That column holds the
**current** unpaid amount and carries no history whatsoever. Ask it what a
customer owed on 31 October and it returns what they owe *now* for invoices
raised by then — a different number, and one that looks entirely plausible
on a printed statement going into an envelope.

So statements are built by replaying the ledger: every journal line on 1200
Accounts Receivable carrying that customer's id, in date order.
`JournalLine.customerId` already existed for this, and its comment in the
schema says so — it "drives A/R and A/P aging without extra tables".

Two things follow for free:

- **The opening balance at any date is exact**, because it is what the
  ledger said that morning rather than what the documents say today.
- **The sum of every customer's balance is the 1200 control account by
  construction**, which is the one thing a statement must never disagree
  with. A customer reading a figure the books do not hold is how a shop
  loses an argument.

Suite 16 proves the first point the only way that really demonstrates it:
it asks for a statement ending the day *before* the account's first
movement. The ledger says nothing was owed. A statement reading `balanceDue`
would have said 8,245.43.

### The screen proves itself before it offers to print

The run sums every customer balance and compares it against 1200 before
showing a print button, and says which it found. If the two disagree it says
**do not send these out** and names the usual cause — a posting to 1200 with
no customer against it, which `npm run verify` will name exactly.

That failure mode is not hypothetical-only: `JournalLine.customerId` is
nullable, because A/P lines use `vendorId` instead, so nothing in the schema
prevents an A/R posting without one. It is now the first of three integrity
checks here, and the strongest of the three is **per-customer**: the existing
A/R check reconciles in aggregate, where two customers' errors can cancel
out, and per customer they cannot.

### The one thing the ledger cannot tell you

Ageing needs to know which invoice each payment settled. The ledger records
that 400.00 arrived, not which of three invoices it cleared — that lives on
the payment-application rows. Inventing an order here (oldest first, say)
would produce a statement that disagreed with the invoice records the
customer can also see.

So the aged buckets come from the invoices' own outstanding amounts, which is
what the A/R aging report already does. The consequence is that they describe
**today's** unpaid position, not the statement date's — and a back-dated
statement says so on its face rather than quietly presenting one as the
other. The balance brought forward and the balance due remain exact for the
date shown.

### Wording a document that goes out in bulk

A statement showing a credit balance must not say "please pay". One showing
nothing owed must not demand anything at all. Shops post these by the
hundred and a wrongly worded one costs a phone call each time, so the
message is a function of the balance and the overdue portion, with its own
unit tests: clear, in credit, within terms, or overdue with both figures
named.

### It leaves the building, so it carries no cost

No cost, no margin, no profit figure appears on the sheet for any role —
asserted against the sheet itself rather than the page, since the
application's own menus legitimately name reports with those words. Counter
staff *can* run a statement, because it is the customer's own document and
reveals nothing about what the shop paid; they remain refused the profit and
loss.

### One sheet per account, one button

Nobody prints statements one at a time. The bulk run renders every account
with activity or a balance, each on its own page, behind a single print
button — because two customers' statements sharing a page is worse than
useless when they go in different envelopes.

## The two statements, and why a balance sheet does not just balance

Everything else in this system is in service of these two documents. The
balance invariant at the posting chokepoint, the closing date, the
control-account refusal, the cached-balance check — all of it exists so
that a profit and loss and a balance sheet can be trusted. Until now the
system could print a trial balance, which is the raw material, and nobody
hands a trial balance to a bank.

### A trial balance balancing proves almost nothing

The chokepoint refuses any entry whose debits and credits differ, so total
debits equal total credits by construction. The trial balance cannot come
out uneven. That is not the same claim as **assets = liabilities +
equity**, and the gap between the two is where balance sheets go wrong.

Summing debits less credits over every account gives zero. Writing each
class on its natural side:

```
A + COGS + Exp + OtherExp − L − E − Inc − OtherInc = 0
```

which rearranges to

```
A = L + E + (Inc + OtherInc − COGS − Exp − OtherExp)
A = L + E + net income SINCE INCEPTION
```

Income and expense accounts are **nominal**: they accumulate from the first
day the books were kept, and nothing in this system ever posts a year-end
entry closing them out to retained earnings. So the figure sitting in 3900
is only what was explicitly posted there, and the balance sheet balances
only once the cumulative result of every nominal account is carried in
equity as well.

Leave that out and the statement is out by exactly the business's lifetime
profit — while the trial balance goes on balancing, every account shows the
right number, and nothing anywhere looks broken.

### Two computed earnings lines, not one

The figure the identity requires is shown as two lines, split at the fiscal
year boundary:

- **Retained earnings — prior years (not yet closed out)**
- **Net income — fiscal year to date**

One opaque number in equity is the thing that makes an accountant distrust
a balance sheet. Two, labelled, with the fiscal year start named, can be
checked against the profit and loss — and the integrity script does check
exactly that.

They are computed, never posted. The statement says so in as many words,
because a reader who assumes they came from a journal entry will go looking
for one.

### `fiscalYearStartMonth` finally does something

The split needs a fiscal year, and `CompanySettings.fiscalYearStartMonth`
has been there all along: stored, validated, editable in Company Settings,
and audited when changed. **Nothing read it.** Another setting that settled
nothing, in the same family as the permissions that granted nothing — and
the statements are its first consumer.

It matters more than it looks. With a July year start, 15 March 2026
belongs to the year that began 1 July 2025; a calendar-year assumption is
wrong by twelve months there, not by a day. The `financials` unit suite
pins that boundary from both sides.

### Both windows must share the same ceiling

Prior-year earnings is derived as *cumulative minus current year* rather
than queried separately, because two independent queries whose results must
sum exactly to a third will eventually disagree at a boundary — and a
balance sheet out by one day's postings is the hardest kind of wrong to
see.

The cost of that choice is that the subtraction silently absorbs any
inconsistency between the two windows, and the integrity check caught one
on its first run: a bank charge dated **2030-06-30** (suite 11 reconciles
against a far-future statement date) was inside an unbounded cumulative
query and outside the fiscal year, so 32.50 appeared as prior-year earnings
on books with no prior year. Small, plausible, and wrong. Both windows now
bound on the same `asOf`.

The filter is on the **entry's** date, never the line's: cutting a set of
balanced entries by entry leaves a balanced set, because both legs go or
neither does. Cutting by line would break the identity for anything
straddling the boundary.

### Who may read which

| | Profit & Loss | Balance Sheet |
| --- | --- | --- |
| Counter sales | no | no |
| Store manager | **yes** | no |
| Accountant, admin | yes | yes |

The P&L is gated on `reports.view_profit` and that is not a formality: it
sets cost of goods sold against income, so anyone reading one can derive
the margin on every class of part the shop sells. The cost firewall is only
as good as its narrowest gap, and a report is the easiest gap to leave
open.

The balance sheet is gated on `accounting.view_gl` instead, which the store
manager does not hold. How the shop traded and what the company is worth
are different questions, and only one of them is a manager's job.

### Period figures, never running balances

Every figure on both statements is summed from the journal lines in the
period. Nothing reads `Account.balance`, which is a cumulative running
total since inception and would hand back the same answer for any date
range asked for — a report that ignores its own date fields, which is worse
than one that refuses to run.

## The chart of accounts is not reference data

It looks like reference data: a list of numbers and names someone
maintains. Three things in this system are keyed to it, and each breaks
differently.

**The posting engine addresses accounts by literal number.**
`SYSTEM_ACCOUNTS` maps a role to a string — A/R is `"1200"`, not "whichever
account is marked receivable". Renumber 1200 and every invoice stops
posting.

**The general journal's control rule keys on `subType`.** Change 1200's
subType away from `ACCOUNTS_RECEIVABLE` and hand-posting to A/R is silently
permitted again. That is a two-step route around a control, which is the
worst kind, because neither step looks like the thing.

**Normal balance side comes from `type`.** Change an account's type and its
balance flips sides on the trial balance and in the ledger, restating every
period that account has ever appeared in.

So this screen looks administrative and is not, and the rules below are not
fussiness about data entry. Each is a way the books can be made wrong from
a list of names.

### `isSystem` was wrong for five accounts

The column is documented as "true for system accounts the posting engine
depends on. Blocks deletion." It was hand-maintained, and five of the
seventeen accounts in `SYSTEM_ACCOUNTS` were not flagged: **2300** Accrued
Payroll, **4300** Core Charge Income, **4950** Interest Income, **6000**
Wages and **6900** Bank Fees. All five are addressed by literal number by
the payroll accrual, the core charge, cheque writing, the reconciliation's
fee tool and its interest tool respectively.

Nothing could edit an account before this screen existed, so nothing
noticed. Shipping the screen without finding it would have made those five
renumberable and deletable.

The fix is not to tick five boxes. Protection is **derived** from
`SYSTEM_ACCOUNTS`, so adding a role to that constant protects its account
in the same commit, with nobody remembering anything; the seed derives the
column the same way, and `npm run verify` checks that every engine account
exists and is flagged. The literal `isSystem: true` markers in the seed's
list are kept because they document intent at a glance, and they can only
ever add protection, never remove it.

### What is fixed, and when

| | Number | Type | Kind (subType) | Name |
| --- | --- | --- | --- | --- |
| **An engine account** (1200, 2300, …) | fixed | fixed | fixed | editable |
| **Posted to at least once** | fixed | fixed | fixed | editable |
| **Never posted to** | editable | editable | editable | editable |

The name is never locked, because renaming an account restates nothing. The
other three are locked the moment a single posting exists, because all
three change how postings that already happened read on a report that may
already have been filed.

A brand-new account is fully editable, which is the point: a typo made and
noticed a minute later should be correctable rather than permanent.

### Two questions that look like one

The form needs to know which fields *can never* change, so it can disable
the input and show the reason before anyone types. The server needs to know
whether *this particular change* is refused. Deriving the first from the
second does not work — an unchanged field is never refused, so a dialog
opened on A/R showed every field as editable until the user typed into one.

So `coa-rules.ts` exposes both: `lockedFields` for the inputs,
`editRefusals` for whether Save may be pressed. Using the former to gate
Save was the other half of the same mistake, and it disabled Save
permanently for any account with a posting — including for a pure rename,
the one change that is always allowed.

### Numbers belong in their type's block

A liability is 2000–2999, an expense 6000–6999. This is enforced, and not
only for tidiness: the e2e suites' balance reader derives an account's
normal balance side from the leading digit, because a trial balance shows a
negative balance in the opposite column so the column alone is not enough.
An expense numbered 2500 would be read as credit-normal there, and every
delta assertion about it would be silently backwards — the third trap of
exactly that kind in this project.

All 35 seeded accounts already satisfy it, so nothing is grandfathered.

### One A/R, one A/P, one Inventory — but any number of tax accounts

`ACCOUNTS_RECEIVABLE`, `ACCOUNTS_PAYABLE` and `INVENTORY` are singleton
roles. A second account carrying one of those subTypes would be refused by
the general journal — correctly, by the letter of the rule — while nothing
whatsoever derived its balance, so the refusal would be explaining a
subledger that does not exist.

`SALES_TAX_PAYABLE` is deliberately not a singleton. The system keeps a
component account per jurisdiction and **adding a fourth is a documented
need**, so the chart must allow it. `BANK` is not either; there are three
chequebooks already.

### Deactivating, and the balance that would be stranded

An inactive account stays on the trial balance, because a balance cannot be
hidden — but nothing can post to it, so that balance could never be
cleared. An account carrying a balance therefore cannot be deactivated; the
refusal names the figure and says to move it out with a journal entry
first.

Nor can one that something else still names: a product's income or COGS
account, a chequebook's GL account, a tax component's collection account.
Without that check the next invoice for that part fails at posting time,
with an error about an inactive GL account that nobody would connect to the
chart of accounts. The screen loads those counts up-front rather than
leaving it to a failed submit, so a Deactivate button that cannot work is
disabled with the reason on it.

### Delete is only ever for a typo

An account that has ever been posted to is deactivated, never deleted —
deleting it would leave journal lines in an append-only ledger pointing at
nothing. Delete is offered only for an account with no postings, no
balance, no references and no subaccounts, and it needs the account number
typed back rather than just clicked, so a stray click on the wrong row
cannot do it. It is logged as sensitive.

### The depreciation accounts

The seeded chart had no depreciation expense and no accumulated
depreciation, which meant the commonest adjusting entry in any set of books
had nowhere to post — the General Journal was built and then had nothing to
demonstrate. Suite 14 adds **6600 Depreciation Expense** and **1520
Accumulated Depreciation** and posts one, which is also the cleanest proof
that the two modules meet.

## The General Journal, and the accounts it will not touch

A manual journal entry is the only posting in this system with no document
behind it. Every other posting records something that happened — an invoice
was raised, parts arrived, a cheque was printed. This one asserts. That makes
it necessary, because depreciation, an accrual and a correction have no
document to raise, and it makes it the only posting capable of contradicting
the rest of the books rather than describing them.

`accounting.post_journal` existed as a permission from the start, granted to
the accountant and the admin, described as "Post manual journal entries".
Nothing implemented it. The one reference to it in the codebase disabled a
tile on the home screen — which pointed at the wrong URL anyway.

### Two rules it does not define

Debits must equal credits, and nothing may be posted on or before the closing
date. Neither is re-checked in this module. Both live in `postJournalEntry`,
the single routine every posting in the system passes through, and a control
re-implemented at the screen is a control with two definitions — of which the
screen's copy is the one that drifts. The entry form shows a running
difference so the arithmetic is visible while it is being keyed, but the form
is not what refuses it.

### The rule it does define

The balance of 1200 Accounts Receivable is not an opinion. It is the sum of
open invoices less credit memos and payments applied to them, and
`npm run verify` recomputes exactly that and compares the two. The same is
true of 2000 against bills less supplier credits, 2300 against the payroll
subledger, 1300 against the carrying cost of stock on hand, 1100 against
payments taken but not yet banked, and the sales-tax accounts against the tax
lines of the documents that charged them.

So a manual debit to 1200 does not adjust A/R. It makes the control account
disagree with the subledger that is supposed to prove it — and the trial
balance goes on balancing, so nothing anywhere looks wrong. Next month's
statement run is quietly incorrect, and this project's own reconciliation
script is the only thing that would ever say so.

Those accounts are therefore refused, and the refusal names the door to use
instead: a credit memo for a bad debt, a bill or supplier credit for A/P, a
receipt or a quantity adjustment for Inventory. Every one of them has a door
that moves the subledger and the control account together. That is the whole
point of having them.

The rule is keyed on the account's **subType**, not on a list of account
numbers. The seed ships three sales-tax component accounts; a shop that adds
a fourth jurisdiction gets the same protection without anyone remembering to
extend a list. This is the lesson of the warranty-tax defect, which happened
because the mapping from a tax code to its accounts existed in three places.

### Bank accounts warn, they do not block

A bank account is not derived from a subledger, so a manual entry cannot
corrupt it. But the bank reconciliation lists journal lines and labels each
with the cheque or deposit behind it, and a manual line has none — it appears
on the worksheet as an unlabelled amount that whoever reconciles has to take
on trust.

That is a warning and not a refusal, deliberately. Moving money from
operating to payroll is a real fortnightly need and there is **no Transfer
Funds screen yet**. Blocking the only available door would make the module
useless for the thing a two-chequebook shop most needs it for. The warning
says what the reconciliation will show, and names Write Cheques, Record
Deposits and the reconciliation's own fee-and-interest tool as the tidier
routes where they apply.

### Reversed, never edited

A posted entry has no Edit and no Delete. It can only be reversed, which
posts its mirror image and leaves the original exactly as it was — so the
books say what was done and what was then undone, which is the only version
of events anyone can check afterwards. Nothing is reversed twice, a reversal
cannot itself be reversed, and an entry produced by a *document* cannot be
reversed here at all: void the document instead, so the document and the
ledger stay in step.

The reversal carries its own date, because the original's month may have
closed since. It is a posting like any other and will be refused on a closed
date, so the field exists to let the accountant pick an open one — not to
work around anything.

### Opening balances are not manual entries

The seed establishes the starting position of the books: inventory on hand
against owner's capital. That posting sets a control account by hand, which
is exactly what this module forbids — and it is correct, because at that
moment no subledger exists to derive the balance from.

Rather than carve an exception into the rule, the posting got its own source.
`JournalSource.OPENING_BALANCE` keeps it out of the general journal, out of
the integrity checks that scan manual entries, and out of the control-account
rule, with no special case anywhere. It had been sitting in the data as
`MANUAL`, which is what surfaced the question.

### Why every one of them is in the compliance register

`postManualEntry` writes its audit row with `isSensitive` set, so manual
entries appear in the compliance report alongside price overrides and voids.
Not because they are suspect — most will be routine month-end adjustments —
but because they are the postings with nothing to go back to. A reviewer
cannot pull an invoice or a cheque to see what one was for; there is only the
row, the name against it, and the memo. That is also why the memo is required
and a five-character one is refused.

## Reconciling the bank, and what it refuses to do

The ledger and the statement always disagree, for entirely legitimate
reasons: a cheque written on the 29th clears on the 4th, a deposit dropped
on Friday lands on Monday. So reconciling never asks "do the two balances
match". It asks a narrower question:

```
  opening balance (last month, proved)
+ everything that has cleared since
= what the bank should now say
```

and if that does not equal what the bank *does* say, something is wrong —
a line entered twice, a transposed figure, a cheque that left the building
without being recorded.

### It posts nothing of its own

That is the design, and it bears stating because it is the single most
common way a reconciliation is abused: a difference of 240.00 nobody can
explain gets a journal entry against "Miscellaneous", the screen goes
green, and the duplicated deposit that caused it is never found. **A
reconciliation that can balance itself proves nothing.** So:

- **Finish is disabled while the difference is non-zero.** Not a warning —
  disabled. Suite 11 asserts it.
- There is exactly one posting path, for a charge or interest line found
  *on* the statement. Those are real transactions the shop had not yet
  recorded. It takes a **kind**, not an account, so it cannot be aimed at
  somewhere convenient.
- Everything else must be fixed where it went wrong.

### What it reconciles

Journal lines against the bank's GL account — not cheques, not deposits.
Every movement of that account is a line there by construction, so a
cheque, a deposit, a card settlement and a manual entry all appear
without the module knowing those words. Nothing can hide from it by being
a kind of document nobody thought of.

The corollary, which the screen made obvious: **each chequebook needs its
own GL account.** Two sharing one cannot be reconciled independently —
their movements commingle, so proving one statement would be done with
the other's transactions. The seed had the payroll chequebook pointing at
1000; it now has 1020, and `verify` refuses the arrangement.

### Three things that cannot happen

- **A cleared cheque cannot be voided.** Voiding reverses the posting,
  which would take money out of the ledger that the bank has genuinely
  paid out — leaving the account permanently unreconcilable. The refusal
  names the statement it cleared on and says what to do instead (a stop
  payment, and a deposit if the bank returns it). Deposits likewise.
- **A line cannot clear twice.** `ReconciliationItem.journalLineId` is
  unique across *all* reconciliations, not within one, so the same
  movement cannot explain January's statement and February's. That is a
  database constraint, not a check.
- **The opening balance cannot be typed.** It is the closing balance of
  the last proved reconciliation, so each month starts from the proved end
  of the one before. Only the most recent reconciliation on an account can
  be reopened, because every later one opens where it closed — and
  reopening is logged as **sensitive**, since unpicking a proved
  reconciliation is exactly the move someone makes to hide a cheque.

### Separation of duties, honestly

Textbook practice keeps reconciling away from whoever writes cheques. In a
shop this size the bookkeeper does both, and pretending otherwise would
mean nobody reconciles. So the accountant holds it, the store manager —
who also writes cheques — does not, and the control moves elsewhere: the
lock, the sensitive log on reopening, and the refusal to void a cleared
cheque.

## Returns, cores and what `restock` means

A credit memo is the only way A/R goes down other than a payment, so every
return — a part, a core, a warranty failure — becomes one. A negative
invoice would have been simpler and wrong: it breaks what an invoice number
means, lets one document both charge and credit, and makes "what did we
take back this month" unanswerable without inspecting signs.

**`restock` is per line, not per memo**, because a saleable return and a
scrapped warranty failure routinely appear on the same credit:

| Line | Customer credited | Stock back | COGS reversed |
| --- | --- | --- | --- |
| returned saleable | yes | yes | yes |
| scrapped (warranty) | yes | **no** | **no** |

A blind mirror of the invoice gets the second row wrong and quietly
overstates inventory. The unit tests in `tests/unit/credit-math.test.mts`
exist mostly to protect that distinction.

Returns pulled from the original invoice are credited **at the price the
part was sold for**, not today's list. That is the main reason the screen
offers "pull from an invoice" at all — a typed-from-scratch return is how a
discounted part comes back at full price.

### Core deposits

A core charge is a refundable deposit on a rebuildable unit. Selling such a
part now adds the deposit line automatically, directly beneath its part — a
counter who has to remember to key it will forget, and the shop eats every
forgotten one. Posting writes a row to the **core register**, so "who owes
us cores" is a query rather than an archaeology exercise across invoices.

Accounting: the deposit is billed to **4300 Core Charge Income** (not
lumped into freight) and debited back when the core returns, so a returned
core nets to zero and an unreturned one stays earned. The stricter
alternative is a liability account; it is more conservative but overstates
what the shop owes for the many cores that never come back. Writing a core
off posts nothing — the income was already earned — it only closes the
register row.

### Two controls worth knowing about

- **You cannot give back more than you sold.** Cumulative credits against
  an invoice are checked against its total, under a row lock, at posting
  time. Without it, crediting the same invoice twice is accepted and A/R
  goes negative — the shop ends up owing money it never took. The e2e
  suite proves the refusal.
- **A core cannot be returned twice.** Outstanding units are re-read
  `FOR UPDATE` inside the posting transaction.

Applying a credit to an invoice posts **no journal entry**: both sides are
already in A/R, so the application settles the subledger and nothing moves
between accounts. `npm run verify` asserts that A/R equals invoices
outstanding less unapplied credits.

## Editing a posted invoice

A posted invoice has moved stock, hit the ledger and changed what a
customer owes. It cannot be mutated in place: that would leave journal
entries describing a document which no longer exists. So an edit is a
**reverse and re-post**, in one transaction — the original's stock goes
back, its posting is mirrored, its core deposits are released, it is
voided with a note naming its replacement, and the replacement is raised
with a new number.

The replacement is raised **through the ordinary `createInvoice` path**,
first. That matters: every rule about price floors, overrides, stock and
posting lives there, and an edit that bypassed them would be a second way
to write an invoice under different rules. If the replacement is refused —
below minimum, say — nothing has been touched and the original stands.
If the reversal then fails, the replacement is rolled back so one sale
never leaves two live invoices.

Reusing the original number would look tidier and read wrong in the
ledger: two different documents would share an identifier and the
reversal pair would be unreadable afterwards.

**Refused, deliberately:** an invoice with a payment applied, or with a
credit memo against it. Both could be unwound automatically. Neither
should be — silently reversing a customer's payment because somebody
fixed a typo is the kind of helpfulness that loses money. The reason is
shown *before* the form opens, not after a twelve-line ticket is retyped.

## Preferences: the most dangerous screen

Nothing here posts to the ledger, which is exactly why it needs care —
these changes have reach with no document of their own to point at
afterwards. Three guards are worth naming:

- **The last administrator cannot be demoted or deactivated.** Otherwise
  there is nobody left who could undo it. You also cannot deactivate the
  account you are signed in with.
- **A tax rate above 25% is refused.** `8.25` typed where `0.0825` was
  meant would overcharge every customer a hundredfold until somebody
  noticed.
- **The price-override hard switch** is audit-logged as *sensitive*.
  Turned off, no below-minimum sale is possible at all — not by a
  manager, not with a code — and the e2e suite proves it by trying.

Changing a tax rate affects new documents only: an invoice snapshots the
rate it was issued at. Terms and tax codes are retired, never deleted,
and the screen shows how many documents point at each so nobody retires
one believing it unused. A new password ends that user's sessions
immediately; so does deactivating them.

## Warranty: two sides that settle separately

A claim has a customer side and a supplier side, and conflating them is
the usual mistake:

- **The customer side** is a credit memo, raised and posted *in the same
  transaction as the approval* — so the claim and the customer's account
  can never disagree about whether they were credited. The customer does
  not wait on the supplier's paperwork.
- **The supplier side** is an *expectation*. `vendorCreditExpected` is a
  number to chase, and nothing is posted for it. Booking a supplier's
  promise as income would let a shop recognise money nobody has agreed to
  pay; `npm run verify` asserts no journal entry ever references a claim.

The recovery posts when it is real, as a supplier credit linked back to
the claim. A failed part is **scrapped by default** — putting it back on
the shelf also puts its cost back into inventory, which hides the
warranty loss in stock instead of showing it in gross margin.

## Undeposited Funds, and why payments wait there

Eleven customers pay by cheque on Tuesday; the statement shows one line of
4,310.00 on Wednesday. If each payment posted straight to the bank, the
ledger would carry eleven entries that can never be matched to that one
line. So a payment lands in **1100 Undeposited Funds** and a deposit moves
the batch across in a single posting:

```
DR  <bank>              the one line the statement will show
CR  Undeposited Funds   clearing the payments that made it up
```

A card settlement taken straight to a bank account skips this and is
never offered on the deposit screen. Voiding a deposit returns the money
and releases its payments to be banked again.

## Returning stock to a supplier: carrying cost, not credit price

A supplier credit for returned parts relieves inventory at the part's
**weighted-average carrying cost**, not at whatever the supplier agreed to
allow. Those differ routinely — a restocking fee, a price change since
purchase — and the gap is a real gain or loss on the return, posted to
cost of goods sold:

```
DR  Accounts Payable    what the supplier allowed
CR  Inventory Asset     what the stock was carried at
DR/CR  COGS             the difference
```

Crediting inventory by the agreed figure instead leaves the valuation
report and the Inventory Asset account disagreeing by exactly that
difference. This is not hypothetical: the first version did precisely
that, and suite 02's valuation reconciliation caught it at 53.80.

A credit that is a *billing correction* rather than a physical return
(`returnsStock` off) never touches inventory at all — nothing moved.

## How a cheque stays honest

A cheque is a *settlement instrument*, never a source of truth for what is
owed. Every stub line points at something the books already know about:

| Stub line | Settles | Posting |
| --- | --- | --- |
| `BILL` | a vendor bill | DR 2000 Accounts Payable |
| `PAYROLL` | a `PayrollEntry` | DR 2300 Accrued Payroll |
| `EXPENSE` / `MANUAL` | nothing — a direct disbursement | DR the chosen expense account |

…and the bank is credited for the total. There is no path in the module
that *creates* a liability, which is what keeps the cheque register
reconcilable against A/P and payroll without a second source of truth.

Accounts controlled by a subledger — A/R, A/P, inventory, Accrued Payroll
and the bank accounts themselves — cannot be chosen on a manual line, in
the UI *or* server-side. A direct GL hit on any of them leaves the control
account and its subledger disagreeing, which is exactly what `npm run
verify` asserts must never happen.

### Where double payment is stopped

1. `@@unique([bankAccountId, chequeNumber])` — the database refuses a reused
   number outright, including under concurrency, and including numbers
   burnt by a void.
2. Balances are re-read `FOR UPDATE` **inside** the posting transaction and
   re-checked against the allocation. Reading a balance *before* the
   transaction is a time-of-check/time-of-use bug: two terminals can both
   see 1,000 outstanding and both pay it.
3. Posting flips `DRAFT -> PRINTED` with a conditional update and asserts
   the row count, so a double-submitted form posts once.
4. A near-identical recent cheque raises a warning the user must
   acknowledge — deliberately a warning, not a block, because paying the
   same retainer twice in a month is legitimate.

Drafts reserve nothing, so two of them may reference the same bill. The
guard is at posting time, and suite 3 proves it rather than asserting it.

### Print alignment

Pre-printed cheque stock never feeds identically on two printers, so the
layout carries two millimetre offsets applied as a print-time translation.
They are edited in **Preferences → Cheque Stock & Print Alignment**, beside
a thumbnail of a letter sheet showing where the block will actually land —
the thumbnail turns red when an offset would push it off the page.

Calibration is done against the **test page** (`/dashboard/cheques/alignment`),
which prints the same outline on ordinary paper with a millimetre rule down
each edge. Hold it against a blank cheque up to the light and read the error
off the rule. The test page deliberately carries no payee, amount or MICR
line and is watermarked: calibrating by printing live cheques burns numbered
stock, and a number spent on a misfeed is spent whether or not anything
legible came out.

Offsets are bounded to ±25mm at one decimal place. Alignment is a correction
for a printer's feed, not a layout tool, and false precision below 0.1mm is
not something a printer can act on.

### Separation of duties

`MANAGER` may prepare a cheque (`banking.write_cheque`) but not post one.
`ACCOUNTANT` may post and void. The person who raises a payment is not the
person who releases it. Alignment is a separate grant again
(`banking.manage_templates`, held by `ACCOUNTANT`): calibrating a printer
changes where ink lands, never an amount, so it does not need company-settings
rights — and Preferences now admits two kinds of visitor, showing each only
the sections their role covers. The signature line is always printed blank — a
system that could place a signature image is a system that can issue a
signed cheque with nobody present.

## Verification

```bash
npx tsc --noEmit && npx next build
```

```bash
npm run verify
```

```bash
npm run db:sync-permissions
```

The last one refreshes the permission catalogue and role grants in an
existing database. The seed does this too, but the seed also writes demo
documents — so when a permission is added (`banking.reconcile` was the
most recent), this syncs it into a database already holding invoices,
cheques and reconciliations, without losing them.

`npm run verify` re-computes the most recent invoice's arithmetic independently
of the application, proves its journal entry balances and that the A/R debit
equals the invoice total, confirms manual labor lines produced no stock
movement, prints a full trial balance, and checks that approved *and rejected*
override attempts were audit-logged. It then reconciles the cheque register:
every cheque's face value against its stub lines, every printed cheque
against its posting, no reused cheque number, every void reversed — and the
four subledger-to-control-account checks: **A/P against bills less
unapplied supplier credits**, **payroll against 2300 Accrued Payroll**,
**A/R against invoices less unapplied credits *and unapplied payments***,
and **Undeposited Funds against the payments not yet banked**. It also
reconciles credit memos (face value against lines, posted against entry,
applied against applications, and no invoice credited beyond its total) and
core deposits (none returned or credited beyond what was charged).

Finally it reconciles sales tax: that each code's jurisdictions sum to its
own rate, that each document's authority split sums to the tax on that
document, that **every posted document which charged tax was split at
all**, and that the per-authority totals agree with the sales-tax accounts
in the ledger, and finally the bank reconciliations: that each completed one still balances, that each opens where the last closed, that no line cleared twice, that nothing was voided after it cleared, and that no two chequebooks share a GL account. Last, the period closes: that nothing was *created* into a period after it closed, that the history is an unbroken chain, that every backwards move is flagged as a reopen, and that every reopen carries a reason. Finally the general journal: that every manual entry balances, that none touches a derived control account, that none is negative or double-sided, that each carries a memo, that every reversal mirrors its original line for line, that nothing was reversed twice, and that every one of them reached the compliance register. Last the chart of accounts: that every cached account balance agrees with its journal lines, that every account the posting engine addresses exists and is flagged, that every number sits in its type's block and every subType agrees with its type, that each singleton control role is held once, that no inactive account carries a balance, and that nothing live points at an inactive account. Finally the two statements: that assets equal liabilities plus equity, that the fiscal-year earnings split sums to the cumulative result, that the profit and loss agrees with the balance sheet, and that every statement section's lines sum to its own total. Last the customer statements: that every A/R line is posted against a customer, that the customer balances sum to 1200, and that each customer's ledger balance equals their own documents — which the aggregate A/R check cannot see, because two customers' errors cancel out in a total. Finally the refunds: that every refund line names a credit memo, that each cheque is drawn to that credit's own customer, that a credit is refunded exactly when its cheque is printed, that nothing was refunded twice, and that no refund exceeds the credit it pays back. Last the fixed asset register: that each asset's accumulated figure agrees with its own charges, that nothing is depreciated past its base, that no charge falls outside an asset's life, that every charge is attached to a posting, that the register's charges equal the ledger's depreciation postings, and that every disposed asset has a date and an entry behind it. 85 checks in all.

Eighteen Playwright suites in `tests/e2e/` cover the behaviour that matters
(`npm run test:e2e`, 691 checks, with the app running on port 3100 — see
`tests/e2e/README.md`), plus fourteen unit suites (`npm run test:unit`, 747 checks) covering the
libraries every figure passes through:

| Suite | Checks | What it protects |
| --- | --- | --- |
| `money` | 74 | half-up rounding through the float traps (`1.005`, `2.675`, `0.1+0.2`), `extend`, column sums, `parseMoneyInput` |
| `pricing` | 34 | **the price floor** — every combination of role ceiling, override grant and the company-wide switch |
| `ledger` | 35 | normal balance sides, aging-bucket boundaries, and that each posting balances |
| `tax-split` | 23 | that the jurisdiction slices **always sum to the tax charged**, including negative (credit) totals |
| `period` | 37 | the closing-date boundary — the closing date itself, the day after, times of day either side, and 29 February in a leap year |
| `reconcile-math` | 53 | that the difference is zero **exactly when** opening plus cleared equals the statement — overdrawn accounts, void pairs, and the float traps |
| `amount-in-words` | 28 | the PAY line of a cheque |
| `credit-math` | 31 | restocked vs scrapped returns, and the 4300 split |
| `depreciation` | 60 | **the final-month true-up** — 10,000 over 36 months would otherwise depreciate to 10,000.08 — plus the in-service convention, catch-up, and what a disposal actually removes |
| `refund-rules` | 26 | which credits can be paid back — a draft has not credited anyone yet, a fully-applied one has nothing left, and an over-applied one is floored rather than refunded as a negative |
| `statement` | 50 | the opening-balance boundary (a line dated ON the from-date is in the period, not brought forward), ageing buckets, and the wording a credit balance is allowed to use |
| `financials` | 90 | **assets = liabilities + equity**, which does not follow from the trial balance balancing — plus the fiscal-year boundary, contra accounts, losses, and the window contract |
| `coa-rules` | 133 | **what may be changed about an account** — protection derived from SYSTEM_ACCOUNTS rather than a flag, the number block, singleton control roles, and what a balance or a posting forbids |
| `journal-rules` | 73 | **which accounts a hand-written entry may touch** — control accounts refused by subType so a new tax jurisdiction is covered automatically, bank accounts warned but allowed, and the balance arithmetic in cents |


**Suite 1 — invoicing and the cost firewall (41 checks).** Counter vs. manager
vs. accountant boundaries; the item-search API asserted at HTTP level with a
counter session cookie against the literal seeded cost; the price-floor block;
a wrong override code; a correct one; the printable invoice.

**Suite 2 — purchasing, payables and receivables (55 checks).** Raise a PO,
receive it short, assert the weighted-average roll-in, bill the receipt, pay
the bill, take a customer payment with an overpayment, then 11 permission
denials and the reconciliation reports.

**Suite 3 — cheques and disbursements (53 checks).** A counter terminal
cannot reach the module at all; a manager may prepare a cheque but not post
one. Then: post a vendor cheque and assert A/P *and* the bank each fell by
exactly the cheque amount; a payroll cheque clears Accrued Payroll rather
than an expense account; voiding reverses the posting and puts the payable
back; **two prepared drafts against the same bill — the second is refused**;
and a cheque number already in the book is rejected even though it was
voided. The trial balance is asserted in balance after every one of those,
and the void is asserted to land in the compliance register.

**Suite 9 — editing a posted invoice (25 checks).** A quantity change
reaches stock, COGS, A/R and the ledger with no double-counting from the
reversal; the original is voided naming its replacement; an invoice with a
payment or a credit memo is refused before the form opens; a core deposit
is re-raised **once**, not left owed twice; and a replacement that breaks
the price floor is refused with **the original left intact**.

**Suite 8 — editable Preferences (26 checks).** The last administrator
cannot be demoted; you cannot deactivate yourself; `8.25` typed as a tax
rate is refused; a discount window past the due date is refused; a new
user can sign in and a deactivated one immediately cannot; and with the
override switch off, a manager genuinely cannot sell below the floor.

**Suite 6 — warranty (34 checks).** A claim is raised from the invoice
line that sold the part; a labor line cannot be claimed and a line cannot
be claimed twice; a counter may raise but not decide; approving for credit
raises and posts the credit in one step with the part **scrapped by
default** (customer credited, inventory unmoved, cost still expensed);
ticking restock does the opposite; denying credits nothing; and recording
an expected supplier recovery posts nothing at all.

**Suite 7 — supplier credits and deposits (31 checks).** A payment lands
in Undeposited Funds and not the bank; a deposit moves the batch as one
ledger line; the same payment cannot be banked twice; voiding releases the
payments; a parts return relieves inventory at **carrying cost** with the
difference to COGS; a billing correction leaves inventory alone; applying
a supplier credit posts nothing.

**Suite 5 — returns, cores and credits (40 checks).** Selling a rebuildable
part bills its core automatically and credits 4300; a counter may write a
return up but not post one; a restocked return puts stock back and reverses
COGS while a **scrapped one does neither but still credits the customer**;
a returned core nets 4300 to zero and closes the register row; a core
cannot be returned twice; crediting an already-credited invoice is refused;
applying a credit moves nothing in the GL; voiding reverses stock, cores
and the posting. Trial balance asserted in balance after every step.

**Suite 12 — closing the books (46 checks).** The accountant closes last
month; the *store manager*, who cannot close anything, then tries to write
an invoice into it and is refused — with the date tried, the closing date
and the first postable date all named. The closing date itself is shut,
the day after works, a future closing date is refused, Close refuses to
move the date backwards, reopening demands a reason and lands in the
compliance register, and the same back-dated invoice then posts. Closing
moves no balance.

**Suite 11 — bank reconciliation (57 checks).** The worksheet shows every
movement of the bank account whatever produced it; Finish is *disabled*
while the difference is non-zero; the trial balance is unchanged by the
reconciliation itself; a cheque that cleared can no longer be voided; the
next month opens where this one closed; and reopening needs a reason and
lands in the compliance register.

**Suite 10 — multi-jurisdiction sales tax (27 checks).** A 1,000.00 sale
splits 60.00 / 2.50 / 20.00 across the state, county and district, nothing
lands in the catch-all account, and a return takes its share back off the
*same* authorities the sale charged.

**Suite 4 — cheque stock and print alignment (28 checks).** The one that
matters: an offset typed into Settings is read back off the printed page's
computed `transform` and asserted to be 3.5mm across and −2mm down. It is
easy to build a settings screen that saves a number nobody reads. Also:
the accountant sees the alignment section and *not* the permission matrix
or company details; out-of-range and sub-0.1mm values are refused and not
stored; exactly one stock stays default after switching; and the change is
audit-logged without cluttering the compliance register.

### Defects these checks caught

Worth recording, because none were visible from reading the code:

1. **`watch()` did not re-render on nested field-array changes** (RHF 7.92).
   The Amount column, the totals panel and the live price check all kept stale
   values while the input showed what the clerk had typed. Fixed by switching
   to `useWatch`. The server-side floor check meant this could never produce an
   underpriced invoice — but the clerk got no warning until they hit Save.

2. **The seed wrote opening balances directly to `Account.balance`** with no
   journal entry behind them. The trial balance sums *postings* rather than the
   cached column — deliberately, since a trial balance built from the figure it
   is meant to validate proves nothing — so it correctly reported drift, and
   the inventory valuation correctly disagreed with the ledger. Both reports
   were right; the seed was lying. It now posts a real `JE-OPENING` entry
   (DR Inventory Asset / CR Owner's Capital).

3. **A supplier return relieved inventory at the credit price, not at
   carrying cost.** Nothing on screen was wrong — the credit was for what
   the supplier agreed to pay. But stock leaves the shelf at what it was
   carried at, and the difference belongs in COGS. The valuation
   reconciliation caught it as a 53.80 disagreement with the ledger.

4. **The warranty credit path posted tax to the wrong accounts.** It built
   its own credit memo and debited the catch-all 2200 account while the
   sale it reversed had credited the state, county and district
   separately, so every authority's liability stayed overstated — visible
   only on a quarterly return nobody had filed yet. The browser suites
   passed; `verify` caught it as a 12.47 drift. The three copies of the
   component resolution are now one (`componentsOf`), and `verify` names
   any posted document that charged tax without being split.

5. **Voiding a document left its per-authority tax snapshot behind**, so a
   voided invoice still appeared on the return. Caught the same way, fixed
   in the void and edit paths.

6. **The bulk tick marked voided cheques as having cleared the bank.**
   "Tick everything to the statement date" took every line dated on or
   before it — including a void cheque's original posting *and* its
   reversal. The pair nets to zero, so the difference never noticed and
   the screen looked right; only the record was wrong, showing a cheque
   the bank never paid as having cleared. Caught by the reconciliation
   checks, which compare the void time against the time the line was
   ticked. The bulk tick now skips any entry that was reversed, derived
   from `isReversal`/`reversesId` rather than from knowing what a cheque
   is.

7. **Both chequebooks pointed at the same GL account.** The seed gave
   Operating and Payroll Checking the same account, which cannot be
   reconciled independently — proving one statement would use the other's
   transactions. Invisible until there was a screen that asked the
   question. Payroll now has 1020, and `verify` refuses the arrangement.

8. **"Reopen everything" stored a magic date at the epoch.** The
   `closedThrough` column started out non-null, so reopening everything
   was recorded as a closing date of 1 January 1970 to keep "the latest
   row wins" as the only rule. The screen then cheerfully reported the
   books as closed through 1970 — which is what a sentinel value always
   does eventually. The column is now nullable and null means open.

9. **The reconciliation's difference hint suggested a line that cannot
   exist.** "Out by 0.01 — a line of 0.01 ticked on the wrong side would do
   exactly this" is false: a line on the wrong side moves a reconciliation
   by *twice* its own amount, so it can only ever produce an EVEN number of
   cents. The code rounded the half instead of refusing it, and sent
   whoever was reconciling hunting for a half-cent line. It had been there
   since the reconciliation screen was written and all 48 of that suite's
   checks passed over it, because the one assertion covering a one-cent
   difference only looked for the string `0.01` — which the correct half of
   the message also contains. Found by extracting the rule for the general
   journal to use and then writing a test for the extracted version. The
   lesson is the weak assertion, not the arithmetic.

10. **A home-screen tile pointed at a screen that did not exist, and
    checked the wrong permission.** "Record Deposits" linked to
    `/dashboard/accounting/deposits`; the implemented route is
    `/dashboard/deposits`, so the tile fell through to the
    not-built-yet catch-all. It was also gated on
    `accounting.post_journal` rather than `banking.record_deposit`, so the
    manager — who can record a deposit — saw it disabled, while the
    accountant saw it enabled and got the placeholder. Found by listing
    every `href` in the codebase and checking each against the real route
    table; it was the only broken one, which is why it had survived.

11. **The opening balance was recorded as a hand-written entry.** The
    seed's inventory-against-capital posting carried
    `JournalSource.MANUAL`, which the new control-account rule would have
    had to carve an exception for — it debits 1300 Inventory, which is
    exactly what the rule forbids. It is not a manual entry: it is the one
    posting that may legitimately set a control account by hand, because
    at that moment no subledger exists to derive it from. Giving it its own
    source, `OPENING_BALANCE`, removed the special case from the rule, from
    the general journal listing and from the integrity checks at once. A
    rule that needs an exception on day one is usually a modelling
    question wearing a different hat.

12. **`isSystem` was wrong for five of the seventeen accounts the posting
    engine depends on.** The column is documented as "true for system
    accounts the posting engine depends on. Blocks deletion", and 2300
    Accrued Payroll, 4300 Core Charge Income, 4950 Interest Income, 6000
    Wages and 6900 Bank Fees were all addressed by literal number in
    `SYSTEM_ACCOUNTS` and none of them was flagged. It was latent because
    nothing could edit an account until the chart-of-accounts screen
    existed; shipping that screen without finding it would have made all
    five renumberable and deletable, breaking the payroll accrual, the core
    charge, cheque writing and the reconciliation's fee and interest tools.
    Found by diffing `SYSTEM_ACCOUNTS` against the flag before writing any
    of the screen. The fix was not to tick five boxes: protection is now
    derived from the constant, the seed derives the column, and `verify`
    checks both.

13. **The chart-of-accounts dialog showed every field as editable on a
    system account.** The rules module answered "is this change refused?",
    which for a field nobody has touched is always *no* — so a dialog
    opened on 1200 Accounts Receivable offered its number, type and kind
    for editing and only refused on submit. The form was asking the wrong
    question: it needed "could this field ever change?". Both now exist as
    separate functions, because they are separate questions. The other half
    of the same mistake came straight after: gating Save on the *locks*
    disabled it permanently for any account with a posting, including for a
    pure rename, which is the one change always allowed.

14. **The first run of the balance-sheet checks caught my own query.** The
    cumulative window had no upper date bound while the fiscal-year window
    did, so a bank charge dated **2030-06-30** — suite 11 reconciles
    against a far-future statement date — sat inside one and outside the
    other. The difference surfaced as 32.50 of "prior year earnings" on a
    set of books with no prior year. The identity still held, every
    account was right, and the figure was small and plausible: nothing
    except a check that recomputed the split would have said a word. Both
    windows now share the same ceiling, and the subtraction's contract is
    documented where it is relied on.

15. **A test helper turned a 1,240.25 loss into a 1,240.25 profit.**
    `formatAccounting` renders negatives in parentheses with no minus sign,
    which is correct for a financial statement; the suite's figure parser
    stripped everything but digits and a dot. The assertion that failed was
    not one about a sign — it was a later delta, failing by twice the
    figure for no visible reason. That is the **third** version of this trap
    here: the shared ledger helper already documents two about the trial
    balance's columns. The accounting-bracket parser now lives in that same
    shared helper, with the other two.

16. **A sidebar icon key that does not exist still typechecks.** The
    sidebar's `icon` field is typed `IconName`, a strict union, and the
    section array is annotated `ShortcutSection[]` — and
    `icon: "definitelyNotAnIcon"` compiles clean. The `...(cond ? ([{...}]
    as const) : [])` spread the layout uses for permission-gated items
    loses the contextual type, so every one of the twenty-odd sidebar
    icons is effectively unchecked and an invented key renders nothing at
    all. Found by using one. The impact is a missing 16px glyph rather
    than a wrong figure, so it is recorded here rather than fixed by
    restructuring shared layout code mid-module — but it is the second
    time an invented design-system name has got past the compiler in this
    project.

17. **Every refund void rolled back silently.** The new builder refuses to
    construct a `CREDIT_REFUND` journal line without a customer, because an
    A/R line with nobody against it is money the control account holds that
    no statement will ever show. The **void** path rebuilds the original
    posting in order to reverse it, and I had not passed the customer
    through — so the guard fired, the transaction rolled back, and the
    cheque stayed PRINTED with the credit still marked REFUNDED. Caught by
    the guard doing its job on the way in rather than by anything noticing
    afterwards.

18. **A test assertion passed by matching a button.** `/Voided|VOID/i`
    against the page body matches the **Void button's own label**, so "the
    cheque is voided" passed green while nothing had been voided at all —
    and the three assertions after it failed instead, which is how the bug
    above was found. Suite 3 had it right all along with the past tense
    only. The same shape as the `figure("Difference")` and the
    `h4.includes("0.01")` traps: an assertion loose enough to match the
    furniture tells you nothing.

19. **Reading a balance navigated away from the form.** The e2e helper
    `balanceOf` works by *going to the trial balance* and reading it, so
    calling it halfway through filling a form silently leaves the page and
    the next click finds nothing. It looks like an assignment and behaves
    like a navigation. The fix is ordering — capture the ledger before
    opening the form — but the lesson is that a helper which navigates
    should probably say so in its name.

20. **The click-then-waitForLoadState race, for the third time.**
    `await locator.click(); await page.waitForLoadState("networkidle")` can
    resolve against the page still on screen, before the click's navigation
    has begun, so the assertions afterwards read the OLD document. It
    passes most of the time, which is what makes it expensive: it fails
    later, in a different assertion. Having now caused three separate false
    failures in this project, it is fixed once as `followLink` in
    `tests/e2e/_ledger.mjs` rather than locally a fourth time.

## Backup and recovery

`npm run db:backup` takes a compressed `pg_dump` into `./backups`, then reads
it back with `pg_restore --list` to prove it is usable. A dump that cannot be
read back is deleted and the command exits non-zero, because a backup that has
never been restorable is the usual way a backup routine turns out to be
worthless. The newest 14 are kept (`-- --keep 30` to change it, `-- --out
/path` to write elsewhere). Foreign files in that folder are never touched.

Needs `pg_dump` and `pg_restore` on the machine, and uses `DIRECT_URL` when set
(a transaction-mode pooler is the wrong thing to dump through). It cannot run
inside a Vercel function; run it from a scheduled job on a machine you control,
or rely on your database host's own backups as well. Dumps contain customer and
financial data and are git-ignored; store them somewhere access-controlled.

**Restoring is deliberately not scripted**, because it overwrites live data. Do
it by hand, and rehearse it into a scratch database first:

```bash
createdb gill_restore_test
pg_restore --no-owner --dbname gill_restore_test backups/gill-YYYYMMDD-HHMMSS.dump
# point a throwaway DATABASE_URL at it and run `npm run verify`
```

Only restore over the live database (`--clean --if-exists`) once that rehearsal
has passed. A backup you have never restored is a hope, not a backup: schedule
the rehearsal.

## Deploying to Vercel

The app runs on Vercel as a normal Next.js project. Four things need setting
up, and three of them are about the database rather than the app.

### 0. This project is not yet in Git

There is no `.git` directory here. Vercel builds from a connected Git
repository (GitHub, GitLab or Bitbucket) and the preview/production split that
`MIGRATE_ON_BUILD` exists to protect is defined in terms of branches, so a
repository is the first requirement, not an optional nicety:

```bash
git init && git add -A && git commit -m "Initial commit"
```

Check `git status` before that first commit: `.gitignore` excludes `.env`,
`node_modules/`, `.next/` and `.vercel`, and `prisma/migrations/` must be
**committed** — it is the deployment's only record of what the database should
look like.

(`npx vercel --prod` can deploy a local directory without a repository. It
works, and it gives up per-branch previews, build provenance and any ability
to tell a preview deployment from a production one — which is exactly the
distinction the build script relies on.)

### 1. Migrations exist now — baseline before the first deploy

This project was developed with `prisma db push`, which applies a schema
without recording that it did. That is fine on a laptop and unusable in
production: there is no history, so no deployment can know what to change.

`prisma/migrations/0_init/` is a baseline generated from the schema. It was
checked by applying it to an empty database and diffing the result back
against `schema.prisma` — *No difference detected* — so it reproduces the
schema exactly.

**For a new, empty database** there is nothing to do. `migrate deploy` creates
everything:

```bash
npm run db:deploy
```

**For a database that already exists** — anything built with `db push`,
including every local development database — the baseline must be marked as
already applied, once, before any deploy touches it:

```bash
npx prisma migrate resolve --applied 0_init
```

Skip this and `migrate deploy` will try to `CREATE TABLE` tables that are
already there, fail, and record the migration as failed, which blocks every
later migration until it is resolved by hand. Check which state a database is
in with `npm run db:status`.

From here on, schema changes are made with `npm run db:migrate` (which writes
a new migration) and **not** with `db:push`.

### 2. Two connection strings

```
DATABASE_URL   pooled    — what the app uses
DIRECT_URL     direct    — what migrations use
```

Both are required; the build refuses to start without them. The datasource
block in `prisma/schema.prisma` explains why they differ, and `.env.example`
has provider-specific forms for Supabase and Neon.

The part that is easy to get wrong is `connection_limit=1` on the pooled URL:

```
DATABASE_URL="postgresql://...pooler...:6543/postgres?pgbouncer=true&connection_limit=1"
DIRECT_URL="postgresql://...:5432/postgres"
```

Every warm serverless function is a separate process holding its own Prisma
connection pool, so the per-process limit multiplies by however many functions
are warm at once. Prisma's default is `num_cpus * 2 + 1`, which a few dozen
concurrent functions turn into several hundred connections against a pooler
sized for far fewer. It survives a preview deployment and falls over in
production under exactly the traffic you deployed for, which is the worst
possible way to find out. The build prints a warning if the pooled URL has no
limit set.

Set the function region to match the database region
(`regions` in `vercel.json`, or Vercel → Settings → Functions). Every page in
this app is server-rendered and most make several queries, so a cross-ocean
round trip per query is felt directly. It is deliberately not preset here,
because a confidently wrong region is worse than the default.

### 3. Environment variables

| Variable | Where | Notes |
| --- | --- | --- |
| `DATABASE_URL` | all environments | pooled, `connection_limit=1` |
| `DIRECT_URL` | all environments | direct, port 5432 |
| `SESSION_SECRET` | all environments | min 32 chars, `openssl rand -base64 48` |
| `MIGRATE_ON_BUILD` | optional | see below |

Use a **different** `SESSION_SECRET` for preview and production. Sharing it
means a session cookie minted on a preview URL authenticates against the real
books.

### 4. The build command, and why it does not always migrate

`vercel.json` points the build at `scripts/vercel-build.mjs`, which does three
things: `prisma generate`, then *conditionally* `prisma migrate deploy`, then
`next build`.

`prisma generate` runs unconditionally even though `postinstall` already does
it. Vercel restores `node_modules/` from its build cache and does not re-run
`postinstall` when it does, and the generated client lives inside
`node_modules` — so a cached install can carry a client generated from an
older schema. That fails at runtime, not at build, with a missing model or
column.

The conditional migration is the deliberate part. The obvious build command is
`prisma migrate deploy && next build`, and it is wrong on Vercel the moment a
pull request is opened: **preview deployments get the production environment
variables** unless you have given them their own. A preview of a branch that
adds a migration would apply that migration to the production database, before
the branch is reviewed, while the running production code knows nothing about
the change. If the migration drops a column the outage is immediate.

So migrations run when the deployment is a production one, and otherwise only
when `MIGRATE_ON_BUILD=1` says the target database belongs to this deployment:

| `VERCEL_ENV` | `MIGRATE_ON_BUILD` | Migrates? |
| --- | --- | --- |
| `production` | unset | yes |
| `production` | `0` | no |
| `preview` | unset | **no** |
| `preview` | `1` | yes |
| `development` | unset | no |

Set `MIGRATE_ON_BUILD=1` for Preview only if previews have their own database.
If they share production's, leaving it unset is what protects it.

### Seeding, and what not to do in production

`prisma/seed.ts` writes demo data — customers, parts, invoices, a payroll
accrual — and is for development. It does not run on deploy and should not.

A real deployment needs the reference data without the demo documents:
the chart of accounts, roles, the permission catalogue and role grants. The
permission catalogue in particular lives in the database, so a role granted a
new permission by a code change does not acquire it until the catalogue is
refreshed:

```bash
npm run db:sync-permissions
```

Run that after any deploy that adds a permission. It is additive and rewrites
no documents. (It is also the answer to "why does the accountant get *Access
denied* on a screen their role should reach".)

### Database-level enforcement

Everything this system refuses — counter staff never seeing cost, nothing
selling below its floor without a logged override, nothing posting into a
closed period, the audit log never being rewritten — is enforced **in the
application**. There are no column privileges, row-level security policies or
triggers in the database doing any of it.

For a deployment where this app holds the only credentials, that is a coherent
position. It stops being one as soon as anything else can reach Postgres:

- a hosted provider's auto-generated REST API, which will happily serve the
  cost columns of `products` to whatever can call it;
- a BI or reporting tool connected for read-only dashboards;
- anyone with the connection string and `psql`.

Two migrations would close most of it: column privileges or an RLS policy on
`products` restricting `averageCost` / `lastCost` / `standardCost` to a role
this app does not hand out, and a trigger on `audit_logs` raising on `UPDATE`
and `DELETE`. The second is a few lines of SQL and matters most, because an
audit log that the database will let you edit cannot be offered as tamper-proof
evidence of an override — which is the entire reason it is written.

Neither exists today. Earlier revisions of `schema.prisma` and
`src/lib/audit.ts` claimed they did, naming migrations that were never
written; those comments have been corrected to say what is actually true.
Treat this section as the honest statement of where enforcement lives.
