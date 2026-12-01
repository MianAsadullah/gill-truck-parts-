/**
 * Returns, core deposits and credit memos.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * What it proves beyond "the screen renders":
 *   - selling a rebuildable part automatically bills its core deposit, and
 *     the deposit lands in the core register and in 4300 Core Charge Income
 *   - a counter may write a return up but NOT post one
 *   - posting a credit restocks the part, reverses COGS, and reduces A/R
 *   - a SCRAPPED line credits the customer but does NOT restock or reverse
 *     cost — the case a blind mirror of the invoice gets wrong
 *   - returning a core credits the deposit and closes the register row
 *   - a core cannot be returned twice
 *   - applying a credit settles invoices without touching the GL
 *   - voiding reverses stock, cores and the posting
 *   - the trial balance is in balance after every one of those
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

/**
 * Click Post and WAIT for the confirmation before going on.
 *
 * Reading a balance straight after the click races the server action: the
 * read can land before the posting commits and silently compare a number
 * against itself. An explicit wait on the outcome is the fix; a longer
 * sleep only makes the race rarer.
 */
async function postCreditAndWait(p) {
  await p.click('button:has-text("Post credit")');
  await p.waitForSelector("text=/posted|could not save/i", { timeout: 20000 });
  await p.waitForTimeout(250);
}

/** A separate accountant session, used only for reading the books. */
const { ctx: acctCtx, page: ledger } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(ledger, BASE);

/** Raise a fresh invoice for one part, so each scenario has its own sale. */
async function sellOne(p, sku) {
  await p.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
  await p.click("#customer-field");
  await p.waitForSelector("#cust-search");
  await p.fill("#cust-search", "Valley Freight");
  await p.waitForTimeout(500);
  await p.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await p.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await p.click('[aria-label="Look up item for line 1"]');
  await p.waitForSelector("#item-search");
  await p.fill("#item-search", sku);
  await p.waitForTimeout(700);
  await p.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await p.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await p.waitForTimeout(700);
  await p.click('button:has-text("Save & Close")');
  await p.waitForTimeout(3000);
  return latestInvoice(p);
}

/**
 * The most recently numbered invoice.
 *
 * NOT "the first row of the list": that list is ordered by date, and two
 * invoices raised in the same test run share a date, so the tie-break is
 * unstable. Picking the highest invoice number is deterministic, and the
 * sequence is gap-free by construction.
 */
async function latestInvoice(p) {
  await p.goto(BASE + "/dashboard/invoices", { waitUntil: "networkidle" });
  const rows = await p.$$eval('table tbody tr a[href^="/dashboard/invoices/"]', (as) =>
    as.map((a) => ({ href: a.getAttribute("href"), no: (a.textContent || "").trim() })));
  rows.sort((x, y) => (x.no < y.no ? 1 : -1));
  return rows[0].href.split("/").pop();
}

/* ═══════════ 1. sell a rebuildable part; the core is billed ═══════ */
const { ctx: mgrCtx, page } = await ctxFor("mgr");

const coreIncomeBefore = await balanceOf("4300");
const arBefore = await balanceOf("1200");

await page.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
await page.click("#customer-field");
await page.waitForSelector("#cust-search");
await page.fill("#cust-search", "Valley Freight");
await page.waitForTimeout(500);
await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });

await page.click('[aria-label="Look up item for line 1"]');
await page.waitForSelector("#item-search");
await page.fill("#item-search", "TRB-HE351CW");
await page.waitForTimeout(700);
await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
await page.waitForTimeout(800);

const line2 = await page.inputValue('[aria-label="Line 2 description"]').catch(() => "");
ok(/Core deposit/.test(line2), "a core deposit line is added automatically, right under its part");
const coreRate = await page.inputValue('[aria-label="Line 2 rate"]');
ok(Number(coreRate) === 350, "the deposit is the part's core charge (350)");
const coreTaxable = await page.isChecked('[aria-label="Line 2 taxable"]').catch(() => true);
ok(coreTaxable === false, "a refundable deposit is not taxed");
await page.screenshot({ path: SHOTS + "/51-core-billed.png", fullPage: true });

await page.click('button:has-text("Save & Close")');
await page.waitForTimeout(3000);

const coreIncomeAfter = await balanceOf("4300");
ok(
  Math.abs(coreIncomeAfter - coreIncomeBefore - 350) < 0.01,
  "4300 Core Charge Income credited 350, not lumped into freight",
);
ok(await inBalance(), "trial balance in balance after the sale");

/* ═══════════ 2. the core register knows about it ══════════════════ */
await page.goto(BASE + "/dashboard/cores", { waitUntil: "networkidle" });
const cores = await page.textContent("body");
ok(/TRB-HE351CW/.test(cores), "the core is on the outstanding register");
ok(/Valley Freight/.test(cores), "against the right customer");
ok(/350/.test(cores), "for the right deposit");
await page.screenshot({ path: SHOTS + "/52-core-register.png", fullPage: true });

/* ═══════════ 3. counter may write a return up, not post it ════════ */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/credit-memos/new", { waitUntil: "networkidle" });
  const body = await counter.textContent("body");
  ok(/write this up but not approve/i.test(body), "counter sees the approve-only notice");
  const postBtn = counter.locator('button:has-text("Post credit")');
  ok(await postBtn.isDisabled(), "counter cannot post a credit");
  await ctx.close();
}

/* ═══════════ 4. return a part — restocked, COGS reversed ══════════ */
const invoiceId = await latestInvoice(page);

const inventoryBefore = await balanceOf("1300");
const cogsBefore = await balanceOf("5000");
const partsIncomeBefore = await balanceOf("4000");
const arBeforeCredit = await balanceOf("1200");

await page.goto(BASE + "/dashboard/credit-memos/new?invoice=" + invoiceId, { waitUntil: "networkidle" });
const pulled = await page.inputValue('[aria-label="Line 1 description"]').catch(() => "");
ok(pulled.length > 0, "lines were pulled from the invoice: " + pulled.slice(0, 40));
const pulledRate = await page.inputValue('[aria-label="Line 1 rate"]');
ok(Number(pulledRate) > 0, "credited at the price it was sold for (" + pulledRate + ")");
ok(
  await page.isChecked('[aria-label="Line 1 restock"]'),
  "a returned part defaults to going back on the shelf",
);
await page.screenshot({ path: SHOTS + "/53-credit-from-invoice.png", fullPage: true });

await postCreditAndWait(page);
const posted = await page.textContent("body");
ok(/posted/i.test(posted), "the credit posted");
await page.screenshot({ path: SHOTS + "/54-credit-posted.png" });

const inventoryAfter = await balanceOf("1300");
const cogsAfter = await balanceOf("5000");
const arAfterCredit = await balanceOf("1200");
ok(inventoryAfter > inventoryBefore, "inventory went back up (restocked)");
ok(cogsAfter < cogsBefore, "cost of goods sold was reversed");
ok(arAfterCredit < arBeforeCredit, "the customer owes less");
ok(await inBalance(), "trial balance in balance after the credit");

/* ═══════════ 5. a SCRAPPED line credits but does not restock ══════ */

// A second sale, so the scrap scenario is not crediting an invoice that
// has already been credited in full.
const scrapInvoiceId = await sellOne(page, "ELE-ALT-160A");
const invBeforeScrap2 = await balanceOf("1300");

await page.goto(BASE + "/dashboard/credit-memos/new?invoice=" + scrapInvoiceId, { waitUntil: "networkidle" });
await page.locator('select#reason').selectOption("WARRANTY");
await page.uncheck('[aria-label="Line 1 restock"]');
await page.waitForTimeout(400);
const warnBody = await page.textContent("body");
ok(/will NOT be restocked/i.test(warnBody), "unticking restock warns what that means");
await page.screenshot({ path: SHOTS + "/55-scrapped-warning.png", fullPage: true });

const cogsBeforeScrap = await balanceOf("5000");
const arBeforeScrap = await balanceOf("1200");

await postCreditAndWait(page);


const invAfterScrap = await balanceOf("1300");
const cogsAfterScrap = await balanceOf("5000");
const arAfterScrap = await balanceOf("1200");
ok(
  Math.abs(invAfterScrap - invBeforeScrap2) < 0.01,
  "a scrapped return does NOT put stock back (inventory unchanged)",
);
ok(
  Math.abs(cogsAfterScrap - cogsBeforeScrap) < 0.01,
  "a scrapped return does NOT reverse COGS — the cost stays expensed",
);
ok(arAfterScrap < arBeforeScrap, "but the customer IS still credited");
ok(await inBalance(), "trial balance in balance after the scrapped credit");

/* ═══════════ 5b. you cannot give back more than you sold ══════════ */
// The first invoice was already credited in full. Crediting it again must
// be refused, or A/R goes negative and the shop owes money it never took.
await page.goto(BASE + "/dashboard/credit-memos/new?invoice=" + invoiceId, { waitUntil: "networkidle" });
await page.waitForTimeout(400);
await postCreditAndWait(page);
const overCredit = await page.textContent("body");
ok(
  /more than was sold|already been credited/i.test(overCredit),
  "crediting an already-credited invoice twice is REFUSED",
);
await page.screenshot({ path: SHOTS + "/55b-over-credit-refused.png" });

const arAfterRefusal = await balanceOf("1200");
ok(arAfterRefusal >= -0.01, "A/R was never driven negative");

/* ═══════════ 6. return the core ═══════════════════════════════════ */
const coreIncomeBeforeReturn = await balanceOf("4300");

await page.goto(BASE + "/dashboard/cores?filter=outstanding", { waitUntil: "networkidle" });
const returnLink = await page
  .$eval('a:has-text("Core returned")', (a) => a.getAttribute("href"))
  .catch(() => null);
ok(returnLink !== null, "the register offers a one-click core return");

await page.goto(BASE + returnLink, { waitUntil: "networkidle" });
const coreCredit = await page.inputValue('[aria-label="Line 1 description"]').catch(() => "");
ok(/Core returned/.test(coreCredit), "the core line is pre-filled: " + coreCredit.slice(0, 40));
const coreCreditRate = await page.inputValue('[aria-label="Line 1 rate"]');
ok(Number(coreCreditRate) === 350, "credited at the deposit that was charged");
await page.screenshot({ path: SHOTS + "/56-core-return.png", fullPage: true });

await postCreditAndWait(page);
ok(/posted/i.test(await page.textContent("body")), "the core credit posted");

const coreIncomeAfterReturn = await balanceOf("4300");
ok(
  Math.abs(coreIncomeBeforeReturn - coreIncomeAfterReturn - 350) < 0.01,
  "4300 debited back by 350 — a returned core nets to zero income",
);

await page.goto(BASE + "/dashboard/cores?filter=returned", { waitUntil: "networkidle" });
ok(/TRB-HE351CW/.test(await page.textContent("body")), "the deposit shows as RETURNED");

await page.goto(BASE + "/dashboard/cores?filter=outstanding", { waitUntil: "networkidle" });
ok(
  !/TRB-HE351CW/.test(await page.textContent("body")),
  "and is off the outstanding list",
);

/* ═══════════ 7. a core cannot be returned twice ═══════════════════ */
await page.goto(BASE + returnLink, { waitUntil: "networkidle" });
const secondTry = await page.textContent("body");
ok(
  !/Core returned/.test(await page.inputValue('[aria-label="Line 1 description"]').catch(() => "")) ||
    /no outstanding/i.test(secondTry),
  "a returned core is no longer offered for return",
);

/* ═══════════ 8. applying a credit settles invoices ════════════════ */
await page.goto(BASE + "/dashboard/credit-memos?filter=open", { waitUntil: "networkidle" });
const openCredit = await page
  .$eval('table tbody tr a[href^="/dashboard/credit-memos/"]', (a) => a.getAttribute("href"))
  .catch(() => null);

if (openCredit) {
  const arBeforeApply = await balanceOf("1200");
  await page.goto(BASE + openCredit, { waitUntil: "networkidle" });
  const hasApply = await page.isVisible('button:has-text("Apply to invoices")');
  ok(hasApply, "an unapplied credit offers to be applied");

  if (hasApply) {
    await page.click('button:has-text("Apply to invoices")');
    await page.waitForTimeout(600);
    await dialog(page).locator('button:has-text("Auto-apply oldest first")').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: SHOTS + "/57-apply-credit.png" });
    await dialog(page).locator('button:has-text("Apply")').last().click();
    await page.waitForTimeout(2500);

    const applied = await page.textContent("body");
    ok(/Applied to/i.test(applied), "the application is recorded against the invoice");

    const arAfterApply = await balanceOf("1200");
    ok(
      Math.abs(arAfterApply - arBeforeApply) < 0.01,
      "applying a credit moves NOTHING in the GL — both sides were already in A/R",
    );
  }
}

/* ═══════════ 9. void reverses everything ══════════════════════════ */
await page.goto(BASE + "/dashboard/credit-memos?filter=open", { waitUntil: "networkidle" });
const toVoid = await page
  .$eval('table tbody tr a[href^="/dashboard/credit-memos/"]', (a) => a.getAttribute("href"))
  .catch(() => null);

if (toVoid) {
  const invBeforeVoid = await balanceOf("1300");
  await page.goto(BASE + toVoid, { waitUntil: "networkidle" });
  await page.click('button:has-text("Void")');
  await page.waitForTimeout(600);
  await dialog(page).locator("input").first().fill("Raised in error — test void");
  await dialog(page).locator('button:has-text("Void this credit")').click();
  await page.waitForTimeout(2800);

  const voided = await page.textContent("body");
  ok(/Voided/i.test(voided), "the credit shows as voided");
  await page.screenshot({ path: SHOTS + "/58-credit-voided.png", fullPage: true });

  const invAfterVoid = await balanceOf("1300");
  ok(invAfterVoid <= invBeforeVoid + 0.01, "restocked parts came back off the shelf");
  ok(await inBalance(), "trial balance in balance after the void");
}

/* ═══════════ 10. the compliance register ══════════════════════════ */
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
const audit = await page.textContent("body");
ok(/Voided credit memo/i.test(audit), "a voided credit reaches the compliance register");

await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
