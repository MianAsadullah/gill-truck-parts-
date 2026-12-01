/**
 * Closing the books.
 *
 * Run against a database with documents already in it — i.e. in the
 * ordered suite, which gives it invoices, bills and cheques to try to
 * back-date.
 *
 * Every other control in this system protects a figure while it is being
 * entered. This one protects figures that have already left the building:
 * a filed sales-tax return, a proved bank reconciliation.
 *
 * What this proves:
 *   - nothing can be posted ON or before the closing date, enforced at
 *     the one routine every posting goes through
 *   - the refusal names the date tried, the closing date, and the first
 *     date that WILL post
 *   - a closing date in the future is refused
 *   - moving the date backwards is refused by Close and requires Reopen
 *   - a reopen demands a reason and lands in the compliance register
 *   - after reopening, the same back-dated document posts
 *   - closing does not touch the ledger
 *   - the screen says whether the bank is proved through the date
 *   - only a role with accounting.close_period can see any of it
 *
 * IMPORTANT: this suite closes a period and then reopens everything, so
 * it leaves the books open. A suite that walks away with March shut would
 * break every suite after it.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
import { ledgerReader } from "./_ledger.mjs";
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS " + m); } else { fail++; console.log("FAIL " + m); } };
const money = (s) => Number(String(s).replace(/[^0-9.-]/g, ""));

const b = await chromium.launch();

async function login(page, user) {
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.fill("#email", user);
  await page.fill("#password", "parts123");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard", { timeout: 25000 });
}
async function ctxFor(user) {
  const ctx = await b.newContext({ viewport: { width: 1672, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page, user);
  return { ctx, page };
}
const dialog = (p) => p.locator('[role="presentation"]');

const { ctx: acctCtx, page } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(page, BASE);

/*
 * Two actors, which is how this actually plays out: the ACCOUNTANT closes
 * the period, and it is the STORE MANAGER — who cannot close anything —
 * who tries to write an invoice into it. The accountant cannot raise an
 * invoice at all, so one session could not have tested this.
 */
const { ctx: mgrCtx, page: sales } = await ctxFor("mgr");

/* Dates: close through the end of LAST month, and try to post inside it. */
const now = new Date();
const endPrev = new Date(now.getFullYear(), now.getMonth(), 0);
const iso = (d) =>
  d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const CLOSE_THROUGH = iso(endPrev);
const INSIDE_CLOSED = iso(new Date(endPrev.getFullYear(), endPrev.getMonth(), 15));
const FIRST_OPEN = iso(new Date(endPrev.getFullYear(), endPrev.getMonth() + 1, 1));
const FUTURE = iso(new Date(now.getFullYear() + 1, 0, 31));

/* ═══════════ 0. leave the books open, whatever a prior run did ══ */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
if (/data-figure|Closed through/.test(await page.content())) {
  const already = await page
    .locator('[data-figure="closedThrough"]')
    .first()
    .textContent()
    .catch(() => null);
  if (already) {
    await page.click('button:has-text("Reopen a period")');
    await page.waitForTimeout(700);
    await dialog(page).locator('input[aria-label="Reopen reason"]')
      .fill("Resetting state at the start of the close-the-books suite");
    await dialog(page).locator('button:has-text("Reopen it")').click();
    await page.waitForTimeout(2800);
  }
}

/* ═══════════ 1. the screen explains the control ════════════════ */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
const landing = await page.textContent("body");
ok(/Close the Books/.test(landing), "the accountant can open Close the Books");
ok(/on or before/.test(landing), "it states the rule is ON or before the closing date");
ok(
  /every posting in the system goes through/.test(landing),
  "and that the rule is enforced at the one posting routine",
);
ok(/never — every date is open/.test(landing), "with nothing closed, it says so");
await page.screenshot({ path: SHOTS + "/C1-close-books.png", fullPage: true });

/* ═══════════ 2. the readiness panel ════════════════════════════ */
ok(
  /Statement proved through/.test(landing),
  "it reports, per chequebook, how far the bank is proved",
);
ok(
  /will not stop you|already been checked against/.test(landing),
  "and is explicit about whether that blocks closing",
);

/* ═══════════ 3. a back-dated invoice posts fine BEFORE closing ══ */
// Proving the date itself is postable is what makes the later refusal
// mean something: otherwise the refusal could be any other failure.
const arBefore = await balanceOf("1200");

async function raiseInvoiceDated(dateStr) {
  await sales.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
  await sales.click("#customer-field");
  await sales.waitForSelector("#cust-search");
  await sales.fill("#cust-search", "Valley Freight");
  await sales.waitForTimeout(500);
  await sales.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await sales.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });

  // By id, not by position: the form also carries a service date and a
  // due date, and "the first date input" is the sort of thing that
  // silently becomes the wrong one.
  await sales.fill("#invoiceDate", dateStr);
  // The service date may not be AFTER the invoice date — a real rule in
  // the invoice schema, and back-dating leaves today's service date
  // stranded ahead of it.
  await sales.fill("#serviceDate", dateStr);

  await sales.click('[aria-label="Look up item for line 1"]');
  await sales.waitForSelector("#item-search");
  await sales.fill("#item-search", "BRK-4707");
  await sales.waitForTimeout(700);
  await sales.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await sales.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await sales.waitForTimeout(600);
  await sales.fill('[aria-label="Line 1 quantity"]', "1");
  await sales.fill('[aria-label="Line 1 rate"]', "500");
  await sales.waitForTimeout(600);
  await sales.click('button:has-text("Save & Close")');
  await sales.waitForTimeout(3200);
  return await sales.textContent("body");
}

const preClose = await raiseInvoiceDated(INSIDE_CLOSED);
const arAfterPre = await balanceOf("1200");
ok(
  arAfterPre > arBefore + 0.01,
  "an invoice dated " + INSIDE_CLOSED + " posts while the books are open",
);
ok(!/closed through/i.test(preClose), "and nothing mentions a closed period");

/* ═══════════ 4. a future closing date is refused ═══════════════ */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
await page.fill("#close-date", FUTURE);
await page.click('button:has-text("Close the books")');
await page.waitForTimeout(2200);
ok(
  /cannot be in the future/.test(await page.textContent("body")),
  "a closing date in the FUTURE is refused",
);
ok(
  /stop every invoice/.test(await page.textContent("body")),
  "and the refusal says what it would do to the shop",
);

/* ═══════════ 5. close the month just gone ══════════════════════ */
const tbBeforeClose = await page.evaluate(async () => {
  const r = await fetch("/dashboard/accounting/trial-balance");
  return (await r.text()).length;
});
const arBeforeClose = await balanceOf("1200");

await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
await page.fill("#close-date", CLOSE_THROUGH);
await page.fill("#close-reason", "Month closed, return filed");
await page.click('button:has-text("Close the books")');
await page.waitForTimeout(3000);

const closed = await page.textContent("body");
ok(/Closed through/.test(closed), "the books close");
ok(new RegExp(FIRST_OPEN).test(closed), "and the screen names " + FIRST_OPEN + " as the earliest postable date");
ok(/CLOSED/.test(closed), "the history records it as a close");
ok(/Month closed, return filed/.test(closed), "with the note against it");
await page.screenshot({ path: SHOTS + "/C2-closed.png", fullPage: true });

/* ═══════════ 6. closing moved nothing in the ledger ════════════ */
ok(
  Math.abs((await balanceOf("1200")) - arBeforeClose) < 0.01,
  "closing the books moved no balance",
);
ok(await inBalance(), "trial balance still in balance after closing");
void tbBeforeClose;

/* ═══════════ 7. THE REFUSAL ════════════════════════════════════ */
const arPreAttempt = await balanceOf("1200");
const refused = await raiseInvoiceDated(INSIDE_CLOSED);

ok(
  /closed through/i.test(refused),
  "an invoice dated inside the closed period is REFUSED",
);
ok(new RegExp(CLOSE_THROUGH).test(refused), "the refusal names the closing date");
ok(new RegExp(INSIDE_CLOSED).test(refused), "and the date that was tried");
ok(new RegExp(FIRST_OPEN).test(refused), "and the earliest date that WILL post");
ok(/reopen/i.test(refused), "and says reopening is the remedy");
ok(
  Math.abs((await balanceOf("1200")) - arPreAttempt) < 0.01,
  "and NOTHING was posted — A/R is untouched",
);
ok(await inBalance(), "trial balance in balance after the refusal");
await page.screenshot({ path: SHOTS + "/C3-refused.png", fullPage: true });

/* ═══════════ 8. the closing date itself is shut ════════════════ */
// "Closed through the 31st" has to shut the 31st. Off by one day and the
// last day of every month stays quietly postable.
const onTheDay = await raiseInvoiceDated(CLOSE_THROUGH);
ok(
  /closed through/i.test(onTheDay),
  "the closing date ITSELF is closed, not just the days before it",
);

/* ═══════════ 9. the first open date works ══════════════════════ */
const arBeforeOpenDay = await balanceOf("1200");
const openDay = await raiseInvoiceDated(FIRST_OPEN);
ok(
  !/closed through/i.test(openDay),
  "an invoice dated " + FIRST_OPEN + " is accepted",
);
ok(
  (await balanceOf("1200")) > arBeforeOpenDay + 0.01,
  "and it really posted",
);

/* ═══════════ 10. Close refuses to move the date backwards ══════ */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
const earlier = iso(new Date(endPrev.getFullYear(), endPrev.getMonth() - 1, 15));
await page.fill("#close-date", earlier);
await page.click('button:has-text("Close the books")');
await page.waitForTimeout(2200);
const backwards = await page.textContent("body");
ok(
  /reopening a period that is already closed/.test(backwards),
  "Close REFUSES to move the date backwards",
);
ok(/needs a reason/.test(backwards), "and points at Reopen, which needs a reason");

// The same date twice is refused too.
await page.fill("#close-date", CLOSE_THROUGH);
await page.click('button:has-text("Close the books")');
await page.waitForTimeout(2200);
ok(
  /already closed through/.test(await page.textContent("body")),
  "closing through the same date again is refused as no change",
);

/* ═══════════ 11. reopening demands a reason, and is logged ═════ */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
await page.click('button:has-text("Reopen a period")');
await page.waitForTimeout(700);
const reopenBtn = dialog(page).locator('button:has-text("Reopen it")');
ok(await reopenBtn.isDisabled(), "Reopen is disabled without a reason");
await dialog(page).locator('input[aria-label="Reopen reason"]').fill("short");
await page.waitForTimeout(300);
ok(await reopenBtn.isDisabled(), "and still disabled on a too-short reason");

await dialog(page)
  .locator('input[aria-label="Reopen reason"]')
  .fill("Vendor bill for the closed month arrived late; CPA agreed to restate");
await page.waitForTimeout(300);
ok(!(await reopenBtn.isDisabled()), "a real reason enables it");
await reopenBtn.click();
await page.waitForTimeout(3000);

const reopened = await page.textContent("body");
ok(/Every period is open again/.test(reopened), "reopening everything clears the closing date");
ok(/REOPENED/.test(reopened), "and the history flags it as a reopen, not a close");
await page.screenshot({ path: SHOTS + "/C4-reopened.png", fullPage: true });

await page.goto(BASE + "/dashboard/audit?sensitive=1", { waitUntil: "networkidle" });
const audit = await page.textContent("body");
ok(
  /REOPENED a closed period/.test(audit),
  "the reopen is in the SENSITIVE compliance register",
);
ok(
  /CPA agreed to restate/.test(audit),
  "with the reason recorded against it",
);

/* ═══════════ 12. and now the back-dated document posts ═════════ */
const arBeforeFinal = await balanceOf("1200");
const nowAllowed = await raiseInvoiceDated(INSIDE_CLOSED);
ok(
  !/closed through/i.test(nowAllowed),
  "with the period reopened, the same back-dated invoice posts",
);
ok(
  (await balanceOf("1200")) > arBeforeFinal + 0.01,
  "and A/R moves — which is exactly why reopening is logged",
);
ok(await inBalance(), "trial balance in balance at the end");

/* ═══════════ 13. permissions ═══════════════════════════════════ */
for (const [who, label] of [["counter", "a counter terminal"], ["mgr", "the store manager"], ["purch", "purchasing"]]) {
  const { ctx, page: other } = await ctxFor(who);
  await other.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
  const body = await other.textContent("body");
  ok(/Access denied/.test(body), label + " cannot close or reopen a period");
  ok(!/Close the books/.test(body) || /Access denied/.test(body), "and gets no close button");
  await ctx.close();
}

/* The books are left OPEN: see the header. */
await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
ok(
  /never — every date is open|Every period is open/.test(await page.textContent("body")) ||
    (await page.locator('[data-figure="closedThrough"]').count()) === 0,
  "the suite leaves the books OPEN for every suite after it",
);

await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
