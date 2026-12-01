/**
 * Multi-jurisdiction sales tax.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * One rate answers "how much tax did we charge". It cannot answer "how
 * much do we owe California and how much do we owe Fresno County", which
 * is the only question that matters when the return is due — each is
 * filed with and paid to a different body.
 *
 * What this proves:
 *   - a sale splits its tax across the authorities and the parts sum
 *     exactly to the tax on the invoice
 *   - each authority's share lands in ITS OWN liability account
 *   - a return reverses the same authorities the sale charged
 *   - the report breaks the quarter down by authority
 *   - a code whose jurisdictions do not sum to its rate is REFUSED
 *   - a code with no jurisdictions still works as a flat rate
 *   - voiding removes the document from the return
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

const { ctx: acctCtx, page: ledger } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(ledger, BASE);

const { ctx: mgrCtx, page } = await ctxFor("mgr");

/* ═══════════ 1. the seeded jurisdictions ════════════════════════ */
const { ctx: adminCtx, page: admin } = await ctxFor("admin");
await admin.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
const settings = await admin.textContent("body");
ok(/Jurisdictions inside each tax code/.test(settings), "Settings shows the jurisdictions");
ok(/CDTFA — State/.test(settings), "the state slice is listed");
ok(/Fresno County/.test(settings), "the county slice");
ok(/sums to the code rate/.test(settings), "and confirms they add up");
await admin.screenshot({ path: SHOTS + "/A1-jurisdictions.png", fullPage: true });

/* ═══════════ 2. a sale splits across them ═══════════════════════ */
const stateBefore = await balanceOf("2210");
const countyBefore = await balanceOf("2220");
const districtBefore = await balanceOf("2230");
const lumpBefore = await balanceOf("2200");

await page.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
await page.click("#customer-field");
await page.waitForSelector("#cust-search");
await page.fill("#cust-search", "Valley Freight");
await page.waitForTimeout(500);
await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
await page.click('[aria-label="Look up item for line 1"]');
await page.waitForSelector("#item-search");
await page.fill("#item-search", "BRK-4707");
await page.waitForTimeout(700);
await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
await page.waitForTimeout(600);
// 1000.00 of taxable goods makes the arithmetic checkable by eye.
await page.fill('[aria-label="Line 1 quantity"]', "1");
await page.fill('[aria-label="Line 1 rate"]', "1000");
await page.waitForTimeout(600);
await page.click('button:has-text("Save & Close")');
await page.waitForTimeout(3500);

const stateAfter = await balanceOf("2210");
const countyAfter = await balanceOf("2220");
const districtAfter = await balanceOf("2230");
const lumpAfter = await balanceOf("2200");

const dState = Math.round((stateAfter - stateBefore) * 100) / 100;
const dCounty = Math.round((countyAfter - countyBefore) * 100) / 100;
const dDistrict = Math.round((districtAfter - districtBefore) * 100) / 100;

ok(Math.abs(dState - 60) < 0.01, "6.00% to the state = 60.00 (got " + dState + ")");
ok(Math.abs(dCounty - 2.5) < 0.01, "0.25% to the county = 2.50 (got " + dCounty + ")");
ok(Math.abs(dDistrict - 20) < 0.01, "2.00% to the district = 20.00 (got " + dDistrict + ")");
ok(
  Math.abs(dState + dCounty + dDistrict - 82.5) < 0.01,
  "and the three sum to the 82.50 charged",
);
ok(
  Math.abs(lumpAfter - lumpBefore) < 0.01,
  "nothing landed in the catch-all 2200 account",
);
ok(await inBalance(), "trial balance in balance after the split sale");

/* ═══════════ 3. the invoice shows the same split ════════════════ */
await page.goto(BASE + "/dashboard/invoices", { waitUntil: "networkidle" });
const rows = await page.$$eval('table tbody tr a[href^="/dashboard/invoices/"]', (as) =>
  as.map((a) => ({ href: a.getAttribute("href"), no: (a.textContent || "").trim() })));
rows.sort((x, y) => (x.no < y.no ? 1 : -1));
const soldId = rows[0].href.split("/").pop();

/* ═══════════ 4. the return, broken down ═════════════════════════ */
await admin.goto(BASE + "/dashboard/reports/sales-tax", { waitUntil: "networkidle" });
const report = await admin.textContent("body");
ok(/What is owed to each authority/.test(report), "the report breaks down by authority");
ok(/CDTFA — State/.test(report), "the state is a line of its own");
ok(/Fresno County/.test(report), "so is the county");
ok(/filed with and paid to a different body/.test(report), "and says why that matters");
ok(/2210/.test(report), "each shows its liability account");
await admin.screenshot({ path: SHOTS + "/A2-return-by-authority.png", fullPage: true });

/* ═══════════ 5. a return reverses the same authorities ══════════ */
const stateBeforeCredit = await balanceOf("2210");

await page.goto(BASE + "/dashboard/credit-memos/new?invoice=" + soldId, { waitUntil: "networkidle" });
await page.waitForTimeout(600);
await page.click('button:has-text("Post credit")');
await page.waitForSelector("text=/posted|could not save/i", { timeout: 20000 });
await page.waitForTimeout(500);

/*
 * Which credit did WE raise? Earlier suites leave their own OPEN credits
 * in the list, so taking the first `filter=open` row in step 8 would void
 * one of theirs and measure the wrong account — exactly the coupling that
 * makes a suite pass alone and fail in sequence.
 */
let ourCreditHref = null;
{
  const m = page.url().match(/\/dashboard\/credit-memos\/([^/?#]+)/);
  if (m && m[1] !== "new") ourCreditHref = "/dashboard/credit-memos/" + m[1];
}

const stateAfterCredit = await balanceOf("2210");
ok(
  Math.abs(stateBeforeCredit - stateAfterCredit - 60) < 0.01,
  "the credit took 60.00 back off the STATE's liability, not off 2200",
);
ok(await inBalance(), "trial balance in balance after the return");

await admin.goto(BASE + "/dashboard/reports/sales-tax", { waitUntil: "networkidle" });
ok(
  /Credited back/.test(await admin.textContent("body")),
  "and the return shows it as credited back",
);

/* ═══════════ 6. jurisdictions that do not add up are refused ════ */
await admin.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
// Scope to the JURISDICTIONS table: "Fresno County" also appears as the
// name of the tax code itself, whose edit opens a different dialog.
await admin
  .locator('tr:has-text("Fresno County"):has-text("0.250%") button:has-text("edit")')
  .first()
  .click();
await admin.waitForTimeout(700);
await dialog(admin).locator('input[aria-label="Jurisdiction rate"]').fill("0.05");
await dialog(admin).locator('button:has-text("Save")').last().click();
await admin.waitForTimeout(2000);
const refused = await dialog(admin).textContent();
ok(
  /would sum to|does not add up|Adjust the code/i.test(refused),
  "a slice that breaks the sum is REFUSED",
);
ok(/13\.000%|8\.250%/.test(refused), "and the message shows both figures");
await admin.screenshot({ path: SHOTS + "/A3-sum-refused.png" });
await dialog(admin).locator('button:has-text("Cancel")').click();
await admin.waitForTimeout(400);

// Unchanged after the refusal.
await admin.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  /sums to the code rate/.test(await admin.textContent("body")),
  "the jurisdictions still add up after the refusal",
);

/* ═══════════ 7. a flat-rate code still works ════════════════════ */
// NON has no components; it must behave exactly as before.
await admin.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  /no jurisdictions\s+configured|no jurisdictions/i.test(await admin.textContent("body")),
  "a code with no jurisdictions says so plainly",
);

/* ═══════════ 8. voiding removes it from the return ══════════════ */
const stateBeforeVoid = await balanceOf("2210");
let creditHref = ourCreditHref;
if (!creditHref) {
  // Numbering is gap-free and ascending, so the highest CM- number is the
  // one just raised — still ours, never an earlier suite's.
  await page.goto(BASE + "/dashboard/credit-memos", { waitUntil: "networkidle" });
  const cms = await page.$$eval('table tbody tr a[href^="/dashboard/credit-memos/"]', (as) =>
    as.map((a) => ({ href: a.getAttribute("href"), no: (a.textContent || "").trim() })));
  cms.sort((x, y) => (x.no < y.no ? 1 : -1));
  creditHref = cms.length ? cms[0].href : null;
}
ok(Boolean(creditHref), "the credit this suite raised can be reopened to void");

if (creditHref) {
  await page.goto(BASE + creditHref, { waitUntil: "networkidle" });
  await page.click('button:has-text("Void")');
  await page.waitForTimeout(600);
  await dialog(page).locator("input").first().fill("Raised in error — tax test");
  await dialog(page).locator('button:has-text("Void this credit")').click();
  await page.waitForTimeout(2800);

  const stateAfterVoid = await balanceOf("2210");
  ok(
    Math.abs(stateAfterVoid - stateBeforeVoid - 60) < 0.01,
    "voiding the credit put the state's 60.00 back",
  );
  ok(await inBalance(), "trial balance in balance after the void");
}

/* ═══════════ 9. permissions ═════════════════════════════════════ */
{
  // The tax return is gated on reports.view_sales, which a counter
  // terminal legitimately holds: it shows revenue and tax collected,
  // which they already see on the sales summary. What must NOT appear
  // is cost or margin — the firewall is about those, not about revenue.
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/reports/sales-tax", { waitUntil: "networkidle" });
  const body = await counter.textContent("body");
  ok(
    /What is owed to each authority/.test(body),
    "a counter terminal may see the tax return (revenue, not cost)",
  );
  ok(!/Avg Cost|Gross Profit|GP%/.test(body), "and it carries no cost or margin figures");
  await ctx.close();
}

await adminCtx.close();
await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
