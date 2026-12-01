# End-to-end suites

Eighteen Playwright scripts that drive a running instance through the
behaviour that actually matters: the cost firewall, the price floor, and the
money trail from purchase order through payment to a printed cheque.

They are plain `.mjs` scripts rather than a `@playwright/test` project
because they assert against a *live seeded database* and run in a fixed
order — suite 2 reads stock that suite 1 moved. Promoting them to a proper
test project with per-test fixtures is the natural next step.

**Suite 3 needs a freshly seeded database**: it asserts that the operating
chequebook hands out 6501 as its first number. Run it first, or re-seed
before it.

**Suite 14 needs one as well**: it adds accounts 1520, 6600 and 6690 to the
chart, and cannot add them twice. It detects the case, says so and exits
cleanly rather than failing obscurely.

**Suite 11 needs one too**, for the same class of reason: it asserts that
the first reconciliation on an account opens at 0.00 and that ticking
everything equals the GL bank balance, which are only true before any
reconciliation has been proved. It does clear a stale *in-progress*
reconciliation of its own accord, so an interrupted run does not block the
next one — but a *proved* one means the chain has moved on.

## Playwright is not a declared dependency

These scripts `import pw from "playwright"`, but `playwright` is in neither
`dependencies` nor `devDependencies`. It resolves from whatever is already in
`node_modules`, which means **`npm ci` on a fresh clone will not install it**
and every suite fails with *Cannot find package 'playwright'*. Install it
alongside:

```bash
npm install --no-save playwright
```

Leaving it undeclared is deliberate rather than forgotten. Vercel installs
devDependencies during a production build, and the `playwright` package
downloads a browser on install — so declaring it would add a Chromium
download to every deployment that will never run a test. `--no-save` keeps it
out of the lockfile for the same reason. If these suites ever move to CI, the
right fix is a separate workspace or `playwright-core` pointed at a
system browser, not a devDependency here.

## Running them

```bash
npm run build && npm run start -- -p 3100
```

```bash
npm run db:seed
```

```bash
node tests/e2e/01-invoicing-and-cost-firewall.mjs
```

```bash
node tests/e2e/02-purchasing-payables-permissions.mjs
```

```bash
node tests/e2e/03-cheques-and-disbursements.mjs
```

```bash
node tests/e2e/04-cheque-alignment.mjs
```

```bash
node tests/e2e/05-returns-cores-and-credits.mjs
```

```bash
node tests/e2e/06-warranty.mjs
```

```bash
node tests/e2e/07-vendor-credits-and-deposits.mjs
```

```bash
node tests/e2e/08-preferences.mjs
```

```bash
node tests/e2e/09-invoice-editing.mjs
```

There is also a pure unit suite with no browser and no database, covering
the cheque amount-in-words converter including the float traps (`2.675`,
`0.1 + 0.2`) that a cheque must never get wrong:

```bash
npx tsx tests/unit/amount-in-words.test.mts
```

Requires `playwright` and a Chromium build available to it:

```bash
npm i -D playwright && npx playwright install chromium
```

Override the target with `E2E_BASE_URL`, and the screenshot directory with
`E2E_OUT`.

## What they cover

**01 — invoicing and the cost firewall (41 checks)**

- counter / manager / accountant permission boundaries
- `/api/items/search` asserted at HTTP level with a counter session cookie,
  against the literal seeded cost value — the check that proves the firewall
  is a serialization control and not just hidden columns
- customer pricing by price level, item lookup by OEM cross-reference
- a below-minimum line: the live warning, the blocked save, a **wrong**
  override code rejected server-side, then a valid one accepted
- the invoice detail and the printable invoice, per role

**02 — purchasing, payables, receivables and permissions (55 checks)**

- raise a PO, receive it short, assert the weighted-average cost roll-in
  and that quantity-on-order falls correctly
- bill the item receipt (asserting it does not post the ledger twice),
  then pay the bill
- take a customer payment with an overpayment left on account
- 11 permission denials on the new screens for a counter login
- trial balance in balance with no cached drift, and inventory valuation
  reconciling to the Inventory Asset account

## Re-runnability

Both suites can be run repeatedly against the same database. Two things
made that work and are worth preserving if you edit them:

- vendor invoice numbers are generated per run, because the application
  rejects a duplicate invoice number for the same vendor (correctly)
- the PO cost assertion checks a plausible range rather than a fixed
  literal, because a part's last purchase cost legitimately changes every
  time the suite receives stock

### Suite 3 — cheques and disbursements (53 checks)

Permission boundaries first: a counter terminal has no Cheques entry in the
nav and is denied both the register and the writer; a manager sees the
"prepare but not print" notice.

Then the money:

- an expense bill is entered, and A/P is asserted to carry it
- a vendor cheque pays it — **A/P and the bank are each asserted to fall by
  exactly the cheque amount**, not merely to have changed
- the amount-in-words line is asserted character for character
- the chequebook's first number (6501) is taken
- a payroll cheque clears 2300 Accrued Payroll by exactly the net pay
- voiding reverses the posting, returns the payable, and leaves no orphan
  payment document behind
- **two drafts are prepared against the same bill and the second is refused
  at posting time** — the double-payment guard, proved rather than asserted
- a cheque number already in the book is rejected even though it was voided
- the trial balance is asserted in balance after every one of those steps

The void check earned its place: an early version reversed the bill's
`amountPaid` but left the `BillPayment` and its applications behind, so the
vendor's payment history still claimed the bill was settled. `npm run
verify` caught it; this suite now keeps it caught.

### Suite 4 — cheque stock and print alignment (28 checks)

The check worth having: an offset typed into Settings is read back off the
printable cheque's **computed `transform`** and asserted to be 3.5mm across
and −2mm down. A settings screen that saves a number nobody reads looks
identical to one that works, right up until a run of cheque stock comes out
misaligned.

Also covered:

- a counter terminal cannot reach Preferences or the test page
- an accountant (no `admin.settings`, but `banking.manage_templates`) sees
  the alignment section and **not** the permission matrix or company details
- an out-of-range offset (±25mm) and sub-0.1mm precision are both refused,
  with the stored value left untouched
- exactly one stock remains default after switching which one it is
- the change is audit-logged naming the fields that moved, and is kept
  *out* of the compliance register — alignment cannot change an amount, so
  it is not a compliance exception, unlike a void

### Suite 5 — returns, cores and credits (40 checks)

The distinction this suite exists to protect: a **restocked** return puts
stock back and reverses COGS; a **scrapped** one credits the customer and
does neither. Both are asserted against real account balances, not against
the screen.

Also covered: a core is billed automatically when a rebuildable part is
sold and lands in 4300 Core Charge Income rather than freight; the core
register shows it; a counter can write a return up but not post one;
returning the core nets 4300 back to zero and closes the register row; a
returned core is not offered again; **crediting an already-credited invoice
is refused** so A/R is never driven negative; applying a credit moves
nothing in the GL; and voiding reverses stock, cores and the posting.

Two things this suite taught, both now fixed in the suite itself rather
than papered over:

1. Balances must be read through an **accountant** session. A manager has
   no `accounting.view_gl`, so reading the trial balance as one returns
   "Access denied" and every balance silently reads as zero — which looks
   exactly like a passing test that checks nothing.
2. "The first row of the invoice list" is not a stable way to name an
   invoice: the list sorts by date, and two invoices raised in one run
   share a date. The helper picks the highest invoice number instead.

### Suite 6 — warranty (34 checks)

The claim is raised from the invoice LINE that sold the part, which is
what dates the warranty period and gives a supplier their paperwork.
Approving for credit raises and posts the credit memo inside the same
transaction as the decision.

The assertion that matters: a failed part is **scrapped by default**. The
customer is credited, inventory does not move, and the cost stays
expensed. Ticking restock is tested as the explicit opposite.

The supplier side is asserted to post **nothing** — `verify` separately
checks that no journal entry references a warranty claim at all.

### Suite 7 — supplier credits and deposits (31 checks)

Proves the Undeposited Funds loop end to end: a payment does not reach the
bank, a deposit moves the batch as one ledger line, the same payment
cannot be banked twice, and voiding releases the payments again.

On the payables side, the check that earned its place: returning parts
relieves inventory at **carrying cost**, not at the credit the supplier
allowed, with the difference going to COGS. The first version used the
agreed price and drifted the valuation report from the Inventory Asset
account by 53.80 — suite 02 caught it, and this suite now holds the line.

## A shared helper: `_ledger.mjs`

Reading balances off the trial balance is where three separate bugs hid,
all of which looked like passing tests, so it lives in one place now:

1. A **manager** has no `accounting.view_gl`. Reading the trial balance as
   one returns "Access denied", every balance comes back zero, and every
   delta assertion compares zero to zero and passes. The helper throws
   instead.
2. A **negative balance appears in the opposite column** — Accounts
   Payable at -165 shows as "165.00" under Debit, because that is how a
   trial balance is presented. Reading the number without the column makes
   a liability in debit look like a credit of the same size.
3. **Absolute balance assertions couple suites together.** Suite 03 once
   asserted A/P was at least 1,850 after creating a bill; suite 07's
   supplier credits legitimately reduced it first. Assertions measure
   deltas around the action now.

### Suite 8 — editable Preferences (26 checks)

Configuration rather than transactions, so nothing posts — which is why
the guards matter more, not less. The three worth calling out:

- the **last administrator** cannot be demoted or deactivated, and you
  cannot deactivate the account you are signed in with
- a tax rate of `8.25` where `0.0825` was meant is **refused**
- with the price-override hard switch off, a manager is proved unable to
  sell below the floor — the suite actually tries the sale

Also: a new user can sign in, a deactivated one immediately cannot, a
short password is refused, and an override code is refused for a role
that could never use one.

### Suite 9 — editing a posted invoice (25 checks)

An edit is a reverse and re-post, and the assertions follow the money
rather than the screen: changing 4 units to 2 must move A/R, COGS and
inventory by the difference, not by the whole amount twice.

The two that earned their place:

- a core deposit from the original is **released and re-raised once** —
  without that, editing a cored invoice leaves the customer owing the
  same core twice
- a replacement that breaks the price floor is refused and **the original
  is left intact**, because the replacement is raised through the normal
  `createInvoice` path before anything is reversed

### Suite 10 — multi-jurisdiction sales tax (27 checks)

One rate cannot say what is owed to each authority, and each authority is
filed with separately. The suite sells exactly 1,000.00 of taxable goods
so the arithmetic is checkable by eye — 60.00 to the state, 2.50 to the
county, 20.00 to the district — and then asserts the part that is easy to
get wrong: **nothing lands in the catch-all 2200 account**, and a return
takes its 60.00 back off the STATE's liability rather than off the lump.

It also proves a jurisdiction set that does not sum to the code's rate is
refused, that a code with no jurisdictions still behaves as a flat rate,
and that the counter terminal may read the tax return (it carries revenue
and tax, no cost or margin) — the firewall is about cost, not about
revenue.

The one that earned its place: **voiding the credit must put the state's
60.00 back.** It failed only when the suites ran in sequence, because
step 8 took the first `filter=open` credit in the list, which by then
belonged to an earlier suite. The fix was to void the credit this suite
raised — the third time that same coupling has been found, after suites
03 and 09 — and the failure it was masking was real: the warranty path
posted its credits to the wrong tax accounts.

### Suite 11 — bank reconciliation (57 checks)

The control that catches what nothing else can: a cheque the bank never
saw, a deposit that never landed, a fee nobody recorded.

The three that earned their place:

- **Finish is `disabled`, and the suite asserts the attribute** — not that
  an error appears. A reconciliation that can be filed out of balance is a
  drawer the difference gets put in, so the refusal is checked as a
  property of the control rather than as a message.
- **the trial balance is compared before and after** the whole exercise,
  to prove the reconciliation posted nothing of its own. The only
  movement across fourteen steps is the 32.50 bank fee, which is a real
  transaction found on the statement.
- **a cheque that cleared the bank is then voided — and refused.** This is
  the assertion that matters most, because the void path is in a different
  module and had no reason to know reconciliation existed.

It also proves the chain (July opens at June's proved closing balance), the
refusal of a statement dated before one already proved, the refusal of a
second open reconciliation on one account, that discarding moves nothing in
the ledger, and that reopening needs a reason and lands in the sensitive
compliance register.

A note on the fee step: after recording it the difference moves *away*
from zero by 32.50, because the figure typed from the statement had not
accounted for it. That is correct and the suite asserts it — the fee is
ticked (it came off the statement) but the statement total must be
corrected too.

### Suite 12 — closing the books (46 checks)

Two actors, which is how this plays out in a real shop: the **accountant**
closes the period, and it is the **store manager** — who cannot close
anything — who tries to write an invoice into it. One session could not
have tested this, because the accountant cannot raise an invoice at all;
discovering that was what made the suite right.

The three that earned their place:

- **the closing date itself is shut.** "Closed through the 31st" has to
  shut the 31st. Off by one day and the last day of every month stays
  quietly postable, which is exactly the day a back-dated document would
  be aimed at.
- **the same invoice is raised three times** — before closing (it posts),
  after closing (refused, and A/R is checked to prove nothing landed), and
  after reopening (it posts again). The before and after are what make the
  refusal mean something: without them, the refusal could be any other
  validation failure.
- **closing moves no balance.** A closing date is a rule, not a
  transaction, and the suite checks the ledger did not move.

It also proves a future closing date is refused, that Close will not move
the date backwards (that is Reopen, which needs a reason of its own), that
reopening is disabled on a too-short reason, and that the reopen lands in
the sensitive compliance register with its reason.

**It leaves the books open.** A suite that walked away with last month
shut would break every suite after it — and it cleans up at the start too,
so an interrupted run does not block the next one.

A note on dates: the suite computes them from today rather than hard-coding
any, so it keeps working next month. The invoice form refuses a service
date later than the invoice date, so back-dating sets both.

### Suite 13 — the general journal (54 checks)

Posting by hand: the one posting with no document behind it. Runs last,
reverses what it posts, and leaves the books open, so its net effect on the
ledger is nil.

What it proves, beyond the obvious:

- **The store manager cannot post one.** Neither can the counter. This is
  not a seniority question — the manager can approve a below-floor sale and
  void an invoice, and still cannot write a journal entry, because the two
  jobs are different.
- **A derived control account is refused on the line that chose it**, naming
  the account, naming the credit memo as the door to use instead, and saying
  *why* a balanced entry can still be wrong: the trial balance would not
  notice.
- **A bank account warns and does not block**, because an operating-to-payroll
  transfer has no other door.
- **Debiting and crediting the same account is refused** — it balances and
  moves nothing.
- **The imbalance hint names the short side and the amount**, and suggests the
  figure that, keyed into the wrong column, would produce exactly that
  difference.
- **There is no Edit and no Delete.** The reversal mirrors the entry, the
  original keeps its own figures, the pair returns both accounts to where
  they started, and nothing can be reversed twice.
- **The closing date refuses a journal entry**, which is the architectural
  claim worth testing: the check lives in `postJournalEntry` and was written
  before this module existed, so the refusal can only have come from the
  chokepoint — the form does not block a closed date.

#### What this suite deliberately does NOT test

The server-side control-account refusal. The obvious test is to strip the
`disabled` attribute off the Post button and click anyway — a tampered
client — and it cannot work: **React decides whether to dispatch a synthetic
click from its own props, not from the DOM.** With `disabled={true}` in the
render, removing the attribute makes the button clickable to the browser and
to Playwright (`isDisabled()` returns false) and React still will not call the
handler. Verified with both a real click and `dispatchEvent`; neither reaches
the server.

A test that claimed to prove it would in fact be asserting on the
client-side banner it had already seen. The server's own refusal is covered
where a browser is not in the way: the `journal-rules` unit suite pins which
accounts are refused and why, and `npm run verify` recomputes the rule from
each account's `subType` and scans every manual entry in the database.

### Suite 14 — the chart of accounts (50 checks)

Maintaining the chart, and ending where the module was built to lead: the
seeded chart has no depreciation account, so the suite adds **6600
Depreciation Expense** and **1520 Accumulated Depreciation** and posts an
entry across them. That is also the cleanest proof the general journal and
this screen meet.

What it proves, beyond the obvious:

- **2300 Accrued Payroll is locked even though `isSystem` is false on it.**
  Five engine accounts were unflagged in the seed; protection is derived
  from `SYSTEM_ACCOUNTS`, and this is the check that would notice if it
  went back to trusting the column.
- **An expense numbered 2600 is refused** with the block it belongs in
  named, and Save unavailable.
- **1200 passes the client's block rule and the server still refuses it**,
  because it is reserved — one of the few places in this project where the
  browser can genuinely reach past the client-side check and be stopped.
- **A second Accounts Receivable account is refused**, naming the one that
  holds the role and explaining that the journal would refuse it for a
  subledger that does not exist. **A fourth sales-tax component is
  allowed**, because a new jurisdiction needs one.
- **An account with a posting can be renamed but not renumbered**, and the
  refusal counts the postings.
- **An account carrying a balance cannot be deactivated**, with the figure
  in the reason; reversing the entry that created the balance makes
  deactivation possible, which is the two halves of the rule in sequence.
- **Delete is absent for an account that has been posted to** and present
  for one that has not, and needs the number typed back — the wrong number
  does not unlock it.

### Suite 15 — the two statements (37 checks)

Profit & Loss and Balance Sheet: what the whole ledger exists to produce.
Reverses the entry it posts, so the books end as they began.

What it proves, beyond the obvious:

- **Counter staff can reach neither**, and the P&L's refusal says why — it
  sets cost of goods sold against income, so reading one derives the margin
  on every part. The Report Centre does not even list it for them.
- **The store manager can read the P&L but not the balance sheet.** The
  interesting middle case: how the shop traded is a manager's business,
  what the company is worth is not.
- **The P&L ties to itself** — income less cost of sales is gross profit to
  the cent, gross profit less expenses is operating income, and the printed
  margin matches the figures above it.
- **Balance-sheet accounts never appear on the P&L**, however much A/R or
  Inventory moved in the period.
- **The two statements agree**: the balance sheet's current-year earnings is
  the P&L's net income. Two different builders over different groupings,
  one answer — so a sign error or a missing class in either shows up here.
- **Removing the two earnings lines breaks it**, asserted explicitly. That
  is what stops the "it balances" check from passing by accident.
- **Posting moves both consistently.** A 1,000.00 rent accrual raises the
  P&L's expenses by 1,000.00, lowers net income by 1,000.00, raises the
  balance sheet's liabilities by 1,000.00, lowers current-year earnings by
  1,000.00, leaves assets untouched — and the statement still balances,
  because the liability rose exactly as equity fell.
- **A period with no activity** reports nil rather than an empty table.

#### A trap this suite re-learned

`formatAccounting` renders a negative in parentheses — `(1,240.25)` — with
no minus sign anywhere. A parser that strips everything but digits and a dot
turns a loss into a profit of the same size, and the assertion that fails is
not about the sign: it is a later delta failing by twice the figure. That is
the third version of this trap in this directory, so `parseAccounting` now
lives in `_ledger.mjs` alongside the two about the trial balance's columns.
Use it for anything rendered with `formatAccounting` — the two statements,
and the chart of accounts' balance column.

### Suite 16 — customer statements (31 checks)

The document the customer receives, rather than the report the shop reads.

What it proves, beyond the obvious:

- **The run proves itself against 1200 Accounts Receivable** and says so
  before offering a print button, naming the control account it checked.
- **opening + charges − credits = closing**, read off the rendered page for
  real seeded data rather than computed in the test.
- **A customer in credit is told so and never chased.** The −400.00 account
  is asserted to say "in credit by", to say what happens to the balance, and
  to contain neither "please settle" nor "earliest convenience".
- **The aged buckets sum to their own printed total.**
- **No cost, margin or profit on the sheet** — asserted against
  `[data-statement]`, not the page body, because the application's menus
  legitimately contain those words. The first version of this check scanned
  the whole body and failed on the sidebar.
- **Counter staff can run a statement** (it is the customer's own document)
  while still being refused the profit and loss in the same session.
- **The figures are historical**, which is the whole design. The suite finds
  the account's earliest movement from the statement itself, then asks for a
  statement ending the day before: the ledger says 0.00, and the assertion
  records what `balanceDue` would have said instead — 8,245.43.
- **A back-dated statement warns that its ageing is today's position**, and
  one run to today does not.

#### Two things this suite got wrong first

The historical test originally compared "last month" against "today" after
*claiming* to post an invoice dated today — which it never did. Both windows
returned the same figure and the test failed for the right reason. Worse, the
charge it meant to post could not have been posted that way at all: a journal
entry to 1200 is refused by the control-account rule, and the accountant
cannot raise an invoice. The version above needs no new documents and is
stronger for it.

The helper also navigated to each statement *through* the index, which
deliberately omits accounts with no activity and no balance — exactly the
window the historical check needs. Each account's URL is now resolved once
from a wide run and addressed directly.

### Suite 17 — refunding a credit (28 checks)

Paying a customer back. Runs last and consumes one OPEN credit, so nothing
downstream depends on what it changes.

What it proves, beyond the obvious:

- **The store manager cannot refund**, though they can approve a credit and
  void one. Paying money out is a different job from agreeing a return was
  genuine — not a seniority question.
- **Raising a refund posts nothing.** A/R and the bank are both asserted
  unchanged after the draft exists, and the credit is still OPEN.
- **A second refund cannot be raised** while one is waiting to be printed.
- **Printing is what pays the customer**: A/R rises by exactly the unapplied
  amount, the bank falls by the same, and the credit becomes REFUNDED.
- **The refund reaches the customer's statement**, which can only happen if
  the A/R journal line carries the customer — so this assertion is really
  about the attribution, not the rendering.
- **Voiding puts the credit back** on the account and returns both balances
  to where they started, because the money never left.

#### The bug this suite found, and the assertion that hid it

`buildChequeJournalLines` refuses to build a `CREDIT_REFUND` line without a
customer. The **void** path rebuilds the original posting to reverse it, and
the customer was not being passed through — so every refund void rolled back
silently: the cheque stayed PRINTED, the credit stayed REFUNDED, and nothing
said why.

It was hidden for one run by the assertion `/Voided|VOID/i`, which matches
the **Void button's own label**. "The cheque is voided" passed green while
nothing had been voided; the three assertions after it failed instead, which
is what pointed at the void. Suite 3 had it right with the past tense only.

Same shape as two traps already recorded here — `figure("Difference")`
matching prose, and `h4.includes("0.01")` matching the correct half of a
wrong sentence. An assertion loose enough to match the furniture tells you
nothing.

### Suite 18 — the fixed asset register (28 checks)

Computing the monthly depreciation instead of remembering it.

**Depends on suite 14**, which creates 1520 Accumulated Depreciation. In the
ordered run that has already happened; run alone against a fresh seed, the
Enter-an-asset screen says what is missing rather than failing obscurely.

What it proves, beyond the obvious:

- **The store manager cannot see the register at all** — it needs
  `accounting.view_gl`.
- **Entering an asset posts nothing.** Both 1500 and 1520 are asserted
  unchanged after the asset exists, because the cheque that bought it was
  the posting.
- **The register then reports a difference against the asset accounts**, and
  says in as many words that this is a warning rather than a refusal.
- **The final month trues up**: the form previews 277.78 a month and 277.70
  for the last one, with the assertion naming the 10,000.08 that repeating
  would have produced.
- **The run cannot double-charge.** Clicking it twice for the same month
  charges nothing the second time, and the expense is asserted not to have
  doubled — the database refuses it via `@@unique([assetId, periodKey])`.
- **Disposal removes both balances.** The 722.22 loss is asserted against
  the 1,000 a naive "credit the asset, debit the bank" entry would have
  shown, and all four accounts are checked: cost off 1500, accumulated off
  1520, proceeds into the bank, difference to 6950.

#### Two traps this suite hit, one of them twice over

`balanceOf` reads the trial balance **by navigating to it**, so calling it
halfway through filling a form leaves the page and the next click finds
nothing. It reads like an assignment and behaves like a navigation.

And `click` + `waitForLoadState("networkidle")` raced again — the third time
in this directory. It can resolve against the page still on screen, so the
assertions read the old document. It is now fixed once, as `followLink` in
`_ledger.mjs`, rather than locally a fourth time.

## Unit suites

`npm run test:unit` runs fourteen suites with no browser and no database, over
the libraries every figure passes through. Two things they caught that the
e2e suites could not:

1. **`parseMoneyInput("$(1,050.00)")` returned +1050.** The accounting
   bracket check ran before currency symbols were stripped, so a value
   copied from a statement came back with the wrong SIGN — a plausible
   number rather than an error, which is the worst kind of parsing bug.
2. **`ledger.ts` was entirely `server-only`**, including pure functions
   that need no transaction. A posting that cannot be constructed without
   a database cannot be unit-tested at all, so the builders and the aging
   helpers moved to `ledger-accounts.ts`; `postJournalEntry` stayed behind
   the guard where it belongs.

The pricing suite is the one worth reading: it covers every combination of
role ceiling, override grant and the company-wide hard switch, including
that an ADMIN grant cannot get past the switch when it is off.
