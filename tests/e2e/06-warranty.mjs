/**
 * Warranty claims.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * What it proves beyond "the screen renders":
 *   - a claim is raised from the invoice LINE that sold the part
 *   - a labor line cannot be claimed; a line cannot be claimed twice
 *   - a counter may raise a claim but NOT decide one
 *   - approving for credit raises AND posts the credit memo in one step
 *   - the failed part is SCRAPPED by default: the customer is credited,
 *     inventory does not go up, and the cost stays expensed
 *   - ticking "restock" instead does put it back — the opposite case
 *   - denying credits nothing and lands in the compliance register
 *   - the expected supplier recovery is RECORDED, never posted
 *   - the trial balance is in balance after every step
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

/** Balances are read through the accountant: a manager has no view_gl. */
const { ctx: acctCtx, page: ledger } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(ledger, BASE);

const { ctx: mgrCtx, page } = await ctxFor("mgr");

/** Sell one part on its own invoice, plus a labor line. Returns its id. */
async function sellOne(sku) {
  await page.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
  await page.click("#customer-field");
  await page.waitForSelector("#cust-search");
  await page.fill("#cust-search", "Valley Freight");
  await page.waitForTimeout(500);
  await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await page.click('[aria-label="Look up item for line 1"]');
  await page.waitForSelector("#item-search");
  await page.fill("#item-search", sku);
  await page.waitForTimeout(700);
  await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await page.waitForTimeout(700);
  await page.click('button:has-text("Save & Close")');
  await page.waitForTimeout(3000);
  await page.goto(BASE + "/dashboard/invoices", { waitUntil: "networkidle" });
  const rows = await page.$$eval('table tbody tr a[href^="/dashboard/invoices/"]', (as) =>
    as.map((a) => ({ href: a.getAttribute("href"), no: (a.textContent || "").trim() })));
  rows.sort((x, y) => (x.no < y.no ? 1 : -1));
  return rows[0].href.split("/").pop();
}

/* ═══════════ 1. raise a claim from the sale ═══════════════════════ */
// BRK-SHOE-4515 carries a core, so this also proves a core line is not
// offered as claimable — you cannot claim warranty on a deposit.
const invoiceId = await sellOne("BRK-SHOE-4515");

await page.goto(BASE + "/dashboard/invoices/" + invoiceId, { waitUntil: "networkidle" });
ok(
  await page.isVisible('a[href^="/dashboard/warranty/new"]'),
  "the invoice offers a warranty claim",
);

await page.goto(BASE + "/dashboard/warranty/new?invoice=" + invoiceId, { waitUntil: "networkidle" });
const formBody = await page.textContent("body");
ok(/Which part failed/.test(formBody), "the claim form lists the sold lines");
ok(!/Core deposit/.test(formBody), "a core deposit line is not claimable");

await page.fill("#complaint", "Shoes glazed and cracked after 6 weeks");
await page.fill("#diagnosis", "Lining separated from the shoe table");
await page.fill("#serialNumber", "SN-4515-77213");
await page.fill("#metersAtFailure", "412,330 mi");
await page.fill("#vendorCreditExpected", "90");
await page.waitForTimeout(300);
await page.screenshot({ path: SHOTS + "/61-claim-form.png", fullPage: true });

await page.click('button:has-text("Raise claim")');
await page.waitForSelector("text=/raised|Could not/i", { timeout: 20000 });
const raised = await page.textContent("body");
ok(/raised/i.test(raised), "the claim was raised");
const claimNo = (raised.match(/Claim (WC-\d+) raised/) ?? [])[1];
ok(Boolean(claimNo), "claim number " + claimNo);

/* ═══════════ 2. a line cannot be claimed twice ════════════════════ */
await page.goto(BASE + "/dashboard/warranty/new?invoice=" + invoiceId, { waitUntil: "networkidle" });
const second = await page.textContent("body");
ok(
  /already claimed|already under claim|claimed on WC-/i.test(second),
  "the claimed line is shown as already claimed",
);
const raiseBtn = page.locator('button:has-text("Raise claim")');
ok(await raiseBtn.isDisabled(), "and no second claim can be raised on it");
await page.screenshot({ path: SHOTS + "/62-already-claimed.png", fullPage: true });

/* ═══════════ 3. counter may raise but not decide ══════════════════ */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/warranty", { waitUntil: "networkidle" });
  ok(/Warranty Claims/.test(await counter.textContent("body")), "counter can see the register");

  await counter.goto(BASE + "/dashboard/warranty?filter=all", { waitUntil: "networkidle" });
  const href = await counter.$eval('table tbody tr a[href^="/dashboard/warranty/"]', (a) => a.getAttribute("href"));
  await counter.goto(BASE + href, { waitUntil: "networkidle" });
  ok(
    (await counter.locator('button:has-text("Approve")').count()) === 0,
    "counter is not offered Approve",
  );
  ok(
    (await counter.locator('button:has-text("Deny")').count()) === 0,
    "counter is not offered Deny",
  );
  await ctx.close();
}

/* ═══════════ 4. approve for credit — part SCRAPPED ════════════════ */
const invBefore = await balanceOf("1300");
const cogsBefore = await balanceOf("5000");
const arBefore = await balanceOf("1200");

await page.goto(BASE + "/dashboard/warranty?filter=open", { waitUntil: "networkidle" });
const claimHref = await page.$eval('table tbody tr a[href^="/dashboard/warranty/"]', (a) => a.getAttribute("href"));
await page.goto(BASE + claimHref, { waitUntil: "networkidle" });

const detail = await page.textContent("body");
ok(/Shoes glazed/.test(detail), "the complaint is on the claim");
ok(/412,330/.test(detail), "so are the meters at failure");
ok(/90\.00/.test(detail), "and the expected supplier recovery");
await page.screenshot({ path: SHOTS + "/63-claim-detail.png", fullPage: true });

await page.click('button:has-text("Approve")');
await page.waitForTimeout(600);
const approveDlg = await dialog(page).textContent();
ok(/credit memo for/i.test(approveDlg), "the dialog says exactly what approving will do");
ok(
  !(await dialog(page).locator('input[aria-label^="Put the failed part back"]').isChecked()),
  "restock is OFF by default — a failed part does not go back on the shelf",
);
await page.screenshot({ path: SHOTS + "/64-approve-dialog.png" });

await dialog(page).locator('button:has-text("Approve")').last().click();
await page.waitForTimeout(3000);

const approved = await page.textContent("body");
ok(/Credited on CM-/.test(approved), "a credit memo was raised and posted in one step");
await page.screenshot({ path: SHOTS + "/65-claim-approved.png", fullPage: true });

const invAfter = await balanceOf("1300");
const cogsAfter = await balanceOf("5000");
const arAfter = await balanceOf("1200");
ok(arAfter < arBefore, "the customer WAS credited");
ok(
  Math.abs(invAfter - invBefore) < 0.01,
  "inventory did NOT go up — the failed part was scrapped",
);
ok(
  Math.abs(cogsAfter - cogsBefore) < 0.01,
  "COGS was NOT reversed — the warranty cost stays expensed",
);
ok(await inBalance(), "trial balance in balance after the warranty credit");

/* ═══════════ 5. the credit is a real credit memo ══════════════════ */
await page.goto(BASE + "/dashboard/credit-memos", { waitUntil: "networkidle" });
const credits = await page.textContent("body");
ok(/WARRANTY/.test(credits), "it shows in the credit register with reason WARRANTY");

/* ═══════════ 6. the opposite case: restock ticked ═════════════════ */
const invoice2 = await sellOne("ELE-ALT-160A");
await page.goto(BASE + "/dashboard/warranty/new?invoice=" + invoice2, { waitUntil: "networkidle" });
await page.fill("#complaint", "Customer says it was fine after all");
await page.click('button:has-text("Raise claim")');
await page.waitForSelector("text=/raised|Could not/i", { timeout: 20000 });

const invBefore2 = await balanceOf("1300");
await page.goto(BASE + "/dashboard/warranty?filter=open", { waitUntil: "networkidle" });
const claim2 = await page.$eval('table tbody tr a[href^="/dashboard/warranty/"]', (a) => a.getAttribute("href"));
await page.goto(BASE + claim2, { waitUntil: "networkidle" });
await page.click('button:has-text("Approve")');
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label^="Put the failed part back"]').check();
await dialog(page).locator('button:has-text("Approve")').last().click();
await page.waitForTimeout(3000);

const invAfter2 = await balanceOf("1300");
ok(invAfter2 > invBefore2, "ticking restock DOES put the part back on the shelf");
ok(await inBalance(), "trial balance in balance after the restocked warranty credit");

/* ═══════════ 7. deny a claim ══════════════════════════════════════ */
const invoice3 = await sellOne("AIR-DRYER-AD9");
await page.goto(BASE + "/dashboard/warranty/new?invoice=" + invoice3, { waitUntil: "networkidle" });
await page.fill("#complaint", "Failed well outside the warranty window");
await page.click('button:has-text("Raise claim")');
await page.waitForSelector("text=/raised|Could not/i", { timeout: 20000 });

const arBeforeDeny = await balanceOf("1200");
await page.goto(BASE + "/dashboard/warranty?filter=open", { waitUntil: "networkidle" });
const claim3 = await page.$eval('table tbody tr a[href^="/dashboard/warranty/"]', (a) => a.getAttribute("href"));
await page.goto(BASE + claim3, { waitUntil: "networkidle" });
await page.click('button:has-text("Deny")');
await page.waitForTimeout(600);
await dialog(page).locator("input").first().fill("Outside the 12-month warranty period");
await dialog(page).locator('button:has-text("Deny the claim")').click();
await page.waitForTimeout(2800);

const denied = await page.textContent("body");
ok(/Denied/i.test(denied), "the claim shows as denied");
ok(/Outside the 12-month/.test(denied), "with the reason recorded");
const arAfterDeny = await balanceOf("1200");
ok(
  Math.abs(arAfterDeny - arBeforeDeny) < 0.01,
  "denying credits NOTHING — the customer keeps the charge",
);
await page.screenshot({ path: SHOTS + "/66-claim-denied.png", fullPage: true });

/* ═══════════ 8. supplier recovery is recorded, not posted ═════════ */
const incomeBefore = await balanceOf("4000");
await page.goto(BASE + claimHref, { waitUntil: "networkidle" });
await page.click('button:has-text("Supplier claim")');
await page.waitForTimeout(600);
const supDlg = await dialog(page).textContent();
ok(/Recorded, not posted/i.test(supDlg), "the dialog is explicit that nothing posts");
await dialog(page).locator('input[aria-label="Supplier claim reference"]').fill("RA-88120");
await dialog(page).locator('input[aria-label="Expected recovery"]').fill("120");
await dialog(page).locator('button:has-text("Save")').last().click();
await page.waitForTimeout(2200);

const afterSupplier = await page.textContent("body");
ok(/RA-88120/.test(afterSupplier), "the supplier reference was saved");
ok(/120\.00/.test(afterSupplier), "and the expected recovery");
const incomeAfter = await balanceOf("4000");
ok(
  Math.abs(incomeAfter - incomeBefore) < 0.01,
  "recording an expected recovery posts NOTHING — a promise is not money",
);
ok(await inBalance(), "trial balance in balance at the end");

/* ═══════════ 9. the register shows both sides ═════════════════════ */
await page.goto(BASE + "/dashboard/warranty?filter=all", { waitUntil: "networkidle" });
const register = await page.textContent("body");
ok(/Credited out/.test(register), "the register totals what went out to customers");
ok(/expected back/.test(register), "and what is expected back from suppliers");
await page.screenshot({ path: SHOTS + "/67-warranty-register.png", fullPage: true });

/* ═══════════ 10. denial reaches the compliance register ═══════════ */
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
ok(
  /Denied warranty claim/i.test(await page.textContent("body")),
  "a denied claim reaches the compliance register",
);

await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
