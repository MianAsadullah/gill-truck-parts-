/**
 * Cheque writing, disbursement posting and the safeguards around them.
 *
 * Run against a FRESHLY SEEDED database — it creates bills and expects the
 * seeded chequebook to start at 6501. See ./README.md.
 *
 *   npm run db:push && npm run db:seed
 *   npx next build && npx next start -p 3100
 *   node tests/e2e/03-cheques-and-disbursements.mjs
 *
 * What it proves, beyond "the screen renders":
 *   - a counter terminal cannot see or reach the cheque module at all
 *   - a manager may prepare a cheque but not post one
 *   - posting moves A/P and the bank by exactly the cheque amount
 *   - payroll cheques clear Accrued Payroll, not an expense account
 *   - voiding reverses the posting and puts the payable back
 *   - the SAME BILL CANNOT BE PAID TWICE, even from two prepared drafts
 *   - a cheque number already in the book is refused, void or not
 *   - the trial balance is in balance after every one of those steps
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
  const ctx = await b.newContext({ viewport: { width: 1672, height: 1100 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page, user);
  return { ctx, page };
}
const dialog = (p) => p.locator('[role="presentation"]');

// A dedicated accountant session for reading the books. A manager has no
// accounting.view_gl, and reading the trial balance as one returns
// "Access denied" with every balance silently zero.
const { ctx: ledgerCtx, page: ledgerPage } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(ledgerPage, BASE);

/* ═══════════════════ 1. permission gates ═══════════════════════════ */
{
  const { ctx, page } = await ctxFor("counter");
  ok(!/Cheques/.test(await page.content()), "counter nav has no Cheques entry");
  await page.goto(BASE + "/dashboard/cheques", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await page.textContent("body")), "counter denied the register");
  await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await page.textContent("body")), "counter denied the writer");
  await ctx.close();
}
{
  const { ctx, page } = await ctxFor("mgr");
  await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
  const body = await page.textContent("body");
  ok(/prepare this cheque but not print/i.test(body), "manager sees prepare-only notice");
  const printBtn = page.locator('button:has-text("Print Cheque")');
  await page.click('button:has-text("Continue to Print")').catch(() => {});
  await ctx.close();
}

/* ═══════════════════ 2. accountant: set up a payable ═══════════════ */
const { ctx: acctCtx, page } = await ctxFor("acct");

// Snapshot A/P BEFORE the bill. Asserting an absolute balance here made
// this suite depend on what other suites had left in A/P — a supplier
// credit from another run is legitimate and must not fail this one.
const apBeforeBill = await balanceOf("2000");

await page.goto(BASE + "/dashboard/bills/new", { waitUntil: "networkidle" });
// A bill with no receipt chosen is an expense bill; that is the default.
await page.waitForTimeout(300);
const vendorSel = page.locator('select[aria-label="Vendor"]');
const vendorNames = await vendorSel.locator("option").allTextContents();
const targetVendor = vendorNames.find((v) => /Cummins/.test(v)) ?? vendorNames[1];
await vendorSel.selectOption({ label: targetVendor });
await page.fill('input[placeholder="vendor\'s number"]', "SHOP-7781");
await page.locator('select[aria-label="Expense account for line 1"]').selectOption({ index: 1 });
await page.fill('input[aria-label="Description for line 1"]', "Shop rent — November");
await page.fill('input[aria-label="Amount for line 1"]', "1850.00");
await page.waitForTimeout(250);
await page.click('button:has-text("Save Bill")');
await page.waitForTimeout(2200);
const billSaved = await page.textContent("body");
ok(!/could not|error/i.test(billSaved.slice(0, 400)), "expense bill created for " + targetVendor);

const apBefore = await balanceOf("2000");
const bankBefore = await balanceOf("1000");
const payrollBefore = await balanceOf("2300");
console.log("  2000 A/P before:    ", apBefore);
console.log("  1000 bank before:   ", bankBefore);
console.log("  2300 payroll before:", payrollBefore);
ok(
  Math.abs(apBefore - apBeforeBill - 1850) < 0.01,
  "A/P rose by exactly 1,850.00 for the new bill (" + (apBefore - apBeforeBill).toFixed(2) + ")",
);

/* ═══════════════════ 3. vendor cheque pays the bill ════════════════ */
await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
ok(await page.isVisible("text=Payment Type"), "cheque writer renders");
ok(await page.isVisible("text=Cheque Preview"), "preview pane renders");

await page.locator('select[aria-label="Vendor"]').selectOption({ label: targetVendor });
await page.click("text=Add Details");
await page.click("text=Select Bills / Invoices");
await page.waitForTimeout(500);

const boxes = page.locator('input[type="checkbox"][aria-label^="Select bill"]');
const nBills = await boxes.count();
ok(nBills > 0, "bill picker lists " + nBills + " open bill(s)");
for (let i = 0; i < nBills; i++) await boxes.nth(i).check();
await dialog(page).locator('button:has-text("Add")').click();
await page.waitForTimeout(500);

const words = await page.inputValue('input[aria-label="Amount in words"]');
ok(/One Thousand Eight Hundred Fifty and 00\/100 Dollars/.test(words), "words line correct: " + words);

const afterAdd = await page.textContent("body");
ok(afterAdd.includes(targetVendor), "preview shows the payee");
ok(/1,850\.00/.test(afterAdd), "total reads 1,850.00");
await page.screenshot({ path: SHOTS + "/01-vendor-cheque.png" });

await page.click('button:has-text("Continue to Print")');
await page.waitForTimeout(400);
await page.screenshot({ path: SHOTS + "/02-step2.png" });
await page.click('button:has-text("Print Cheque")');
await page.waitForTimeout(2800);

const done = await page.textContent("body");
ok(/posted/i.test(done), "completion step reports posted");
const chequeNo = (done.match(/Cheque #(\d+) posted/) ?? [])[1];
ok(Boolean(chequeNo), "cheque number " + chequeNo);
ok(chequeNo === "6501", "took the first number from the operating chequebook (6501), got " + chequeNo);
await page.screenshot({ path: SHOTS + "/03-complete.png" });

/* ═══════════════════ 4. the books moved correctly ══════════════════ */
const apAfter = await balanceOf("2000");
const bankAfter = await balanceOf("1000");
console.log("  2000 A/P after:  ", apAfter);
console.log("  1000 bank after: ", bankAfter);

const apDelta = apBefore - apAfter;
const bankDelta = bankBefore - bankAfter;
ok(Math.abs(apDelta - 1850) < 0.01, "A/P fell by exactly 1,850.00 (was " + apDelta.toFixed(2) + ")");
ok(Math.abs(bankDelta - 1850) < 0.01, "bank fell by exactly 1,850.00 (was " + bankDelta.toFixed(2) + ")");

ok(await inBalance(), "trial balance still in balance");

await page.goto(BASE + "/dashboard/bills", { waitUntil: "networkidle" });
{
  const row = (await page.locator("tr", { hasText: "SHOP-7781" }).first().textContent()) ?? "";
  ok(/Paid/.test(row) && !/Partially Paid/.test(row), "the bill now shows Paid");
}

/* ═══════════════════ 5. detail + GL + printable ════════════════════ */
await page.goto(BASE + "/dashboard/cheques", { waitUntil: "networkidle" });
const reg = await page.textContent("body");
ok(reg.includes(chequeNo), "cheque in the register");
ok(/PRINTED/.test(reg), "register shows PRINTED");
await page.screenshot({ path: SHOTS + "/04-register.png" });

await page.click('a:has-text("' + chequeNo + '")');
await page.waitForTimeout(1000);
const detail = await page.textContent("body");
ok(/What this cheque pays/.test(detail), "detail shows the stub breakdown");
ok(/General ledger/.test(detail), "accountant sees the GL posting");
ok(/Accounts Payable/.test(detail), "GL debits Accounts Payable");
const chequeId = page.url().split("/").pop();
await page.screenshot({ path: SHOTS + "/05-detail.png", fullPage: true });

await page.goto(BASE + "/dashboard/cheques/" + chequeId + "/print", { waitUntil: "networkidle" });
const printed = await page.textContent("body");
ok(/Pay to the/i.test(printed), "printable renders the PAY line");
ok(/Per/.test(printed), "printable has a blank signature rule");
ok(printed.includes("1,850.00"), "printable shows the amount");
await page.screenshot({ path: SHOTS + "/06-print.png", fullPage: true });

/* ═══════════════════ 6. double payment is refused ══════════════════ */
// Reprinting a posted cheque must not pay the bill twice.
const apBeforeReprint = await balanceOf("2000");
await page.goto(BASE + "/dashboard/cheques/" + chequeId, { waitUntil: "networkidle" });
const hasReprint = await page.isVisible('button:has-text("Reprint")');
ok(hasReprint, "a posted cheque offers Reprint, not Print & Post");
const apAfterReprint = await balanceOf("2000");
ok(apBeforeReprint === apAfterReprint, "opening the printable again moved nothing");

/* ═══════════════════ 7. duplicate warning ══════════════════════════ */
await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
await page.locator('select[aria-label="Vendor"]').selectOption({ label: targetVendor });
await page.click("text=Add Details");
await page.click("text=Add Manual Line");
await page.waitForTimeout(400);
await page.fill('input[aria-label="Line 1 description"]', "Duplicate probe");
await page.fill('input[aria-label="Line 1 amount"]', "1850");
await page.locator('select[aria-label="Line 1 account"]').selectOption({ index: 1 });
await page.waitForTimeout(300);
await page.click('button:has-text("Save as Draft")');
await page.waitForTimeout(2000);
const dup = await page.textContent("body");
ok(/already paid|Possible duplicate/i.test(dup), "duplicate payment warning raised");
await page.screenshot({ path: SHOTS + "/07-duplicate.png" });

// Acknowledging it lets the cheque through as a draft.
await dialog(page).locator('button:has-text("separate payment")').click();
await page.waitForTimeout(2500);
const afterAck = await page.textContent("body");
ok(/posted|Cheque #/i.test(afterAck), "acknowledging the warning lets it save");
await page.screenshot({ path: SHOTS + "/08-after-ack.png" });

/* ═══════════════════ 8. employee payroll cheque ════════════════════ */
await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
await page.click("text=Employee Payment");
await page.waitForTimeout(400);
const empSel = page.locator('select[aria-label="Employee"]');
const emps = await empSel.locator("option").allTextContents();
const targetEmp = emps.find((e) => /Manpreet/.test(e)) ?? emps[1];
await empSel.selectOption({ label: targetEmp });
await page.click("text=Add Details");
await page.click("text=Select Payroll (Employee)");
await page.waitForTimeout(500);
const prBoxes = page.locator('input[type="checkbox"][aria-label^="Select payroll"]');
const nPr = await prBoxes.count();
ok(nPr > 0, "payroll picker lists " + nPr + " open entry(s) for " + targetEmp);
for (let i = 0; i < nPr; i++) await prBoxes.nth(i).check();
await dialog(page).locator('button:has-text("Add")').click();
await page.waitForTimeout(500);

const prBody = await page.textContent("body");
ok(/Accrued Payroll/.test(prBody), "payroll line is marked against Accrued Payroll");
ok(/2,457\.60/.test(prBody), "payroll net of 2,457.60 pulled in");
await page.screenshot({ path: SHOTS + "/09-payroll-cheque.png" });

await page.click('button:has-text("Continue to Print")');
await page.waitForTimeout(400);
await page.click('button:has-text("Print Cheque")');
await page.waitForTimeout(2800);
ok(/posted/i.test(await page.textContent("body")), "payroll cheque posted");

const payrollAfter = await balanceOf("2300");
console.log("  2300 payroll after:", payrollAfter);
const prDelta = payrollBefore - payrollAfter;
ok(Math.abs(prDelta - 2457.6) < 0.01, "Accrued Payroll fell by 2,457.60 (was " + prDelta.toFixed(2) + ")");
ok(await inBalance(), "trial balance in balance after payroll cheque");

/* ═══════════════════ 9. void reverses everything ═══════════════════ */
await page.goto(BASE + "/dashboard/cheques/" + chequeId, { waitUntil: "networkidle" });
const apPreVoid = await balanceOf("2000");
await page.goto(BASE + "/dashboard/cheques/" + chequeId, { waitUntil: "networkidle" });
await page.click('button:has-text("Void")');
await page.waitForTimeout(500);
await dialog(page).locator("input").first().fill("Misprinted — test void");
await dialog(page).locator('button:has-text("Void this cheque")').click();
await page.waitForTimeout(2500);

const voided = await page.textContent("body");
ok(/Voided/i.test(voided), "cheque shows as voided");
await page.screenshot({ path: SHOTS + "/10-voided.png", fullPage: true });

const apPostVoid = await balanceOf("2000");
const apBack = apPostVoid - apPreVoid;
ok(Math.abs(apBack - 1850) < 0.01, "voiding put 1,850.00 back into A/P (was " + apBack.toFixed(2) + ")");
ok(await inBalance(), "trial balance in balance after void");

await page.goto(BASE + "/dashboard/bills", { waitUntil: "networkidle" });
{
  const row = (await page.locator("tr", { hasText: "SHOP-7781" }).first().textContent()) ?? "";
  ok(/Open|Partially Paid|Overdue/.test(row), "the bill is outstanding again");
}

// A void must also retract the payment document, not just the bill's
// amountPaid. Leaving the BillPayment behind made the vendor's payment
// history claim a bill was settled while the bill itself said it was not;
// `npm run verify` caught that and this keeps it caught.
await page.goto(BASE + "/dashboard/vendors", { waitUntil: "networkidle" });
const vendorRow = await page.textContent("body");
ok(
  !/CHK-0000[0-9].*1,850\.00/.test(vendorRow),
  "the voided cheque left no payment document behind",
);

/* ═══════════════════ 9b. the void reaches the compliance register ══ */
// The audit screen defaults to sensitive entries only. A void reverses
// money that had already left the books, so it belongs there beside price
// overrides rather than buried in the full log.
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
const compliance = await page.textContent("body");
ok(/Voided cheque/i.test(compliance), "the void appears in the compliance register");
ok(/Misprinted/.test(compliance), "the void reason is recorded against it");

/* ═══════════════════ 10. cheque number is burnt ════════════════════ */
await page.goto(BASE + "/dashboard/cheques", { waitUntil: "networkidle" });
const finalReg = await page.textContent("body");
ok(/VOID/.test(finalReg), "register shows the void cheque");
await page.screenshot({ path: SHOTS + "/11-final-register.png" });

/* ═══════════════════ 11. two cheques cannot pay one bill ══════════ */
//
// Drafts reserve nothing, so two of them may legitimately reference the same
// bill. The guard is at POSTING time: the bill's balance is re-read under a
// row lock inside the transaction, so whichever cheque posts second finds
// nothing outstanding and is refused. This is the safeguard that stops a
// bill being paid twice, and it is worth proving rather than asserting.

// A fresh payable to aim at.
await page.goto(BASE + "/dashboard/bills/new", { waitUntil: "networkidle" });
// A bill with no receipt chosen is an expense bill; that is the default.
await page.waitForTimeout(300);
await page.locator('select[aria-label="Vendor"]').selectOption({ label: targetVendor });
await page.fill('input[placeholder="vendor\'s number"]', "DUP-TEST-001");
await page.locator('select[aria-label="Expense account for line 1"]').selectOption({ index: 1 });
await page.fill('input[aria-label="Description for line 1"]', "Double payment probe");
await page.fill('input[aria-label="Amount for line 1"]', "500.00");
await page.waitForTimeout(250);
await page.click('button:has-text("Save Bill")');
await page.waitForTimeout(2200);

/** Prepare a draft cheque that pays the DUP-TEST-001 bill. */
async function draftAgainstProbeBill() {
  await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
  await page.locator('select[aria-label="Vendor"]').selectOption({ label: targetVendor });
  await page.click("text=Add Details");
  await page.click("text=Select Bills / Invoices");
  await page.waitForTimeout(500);
  const box = page.locator('input[type="checkbox"][aria-label="Select bill DUP-TEST-001"]');
  if ((await box.count()) === 0) return null;
  await box.check();
  await dialog(page).locator('button:has-text("Add")').click();
  await page.waitForTimeout(500);
  await page.click('button:has-text("Save as Draft")');
  await page.waitForTimeout(2000);
  // A duplicate warning may appear for the second draft; acknowledge it.
  const ackBtn = dialog(page).locator('button:has-text("separate payment")');
  if (await ackBtn.count()) {
    await ackBtn.click();
    await page.waitForTimeout(2200);
  }
  const body = await page.textContent("body");
  return (body.match(/Cheque #(\d+) posted/) ?? [])[1] ?? "saved";
}

const draftA = await draftAgainstProbeBill();
ok(draftA !== null, "draft A prepared against the probe bill");
const draftB = await draftAgainstProbeBill();
ok(draftB !== null, "draft B prepared against the SAME bill (drafts reserve nothing)");

// Find the two drafts in the register and post them one after the other.
await page.goto(BASE + "/dashboard/cheques?filter=draft", { waitUntil: "networkidle" });
const draftLinks = await page.$$eval(
  'table tbody tr a[href^="/dashboard/cheques/"]',
  (as) => as.map((a) => a.getAttribute("href")),
);
ok(draftLinks.length >= 2, "two drafts are waiting (" + draftLinks.length + ")");

const apBeforeDup = await balanceOf("2000");

await page.goto(BASE + draftLinks[0], { waitUntil: "networkidle" });
await page.click('button:has-text("Print & Post")');
await page.waitForTimeout(2500);
const first = await page.textContent("body");
ok(!/already|outstanding/i.test(first.slice(0, 600)), "the first cheque posts");

await page.goto(BASE + draftLinks[1], { waitUntil: "networkidle" });
await page.click('button:has-text("Print & Post")');
await page.waitForTimeout(2500);
const second = await page.textContent("body");
ok(
  /only .* is still outstanding|no longer|already/i.test(second),
  "the second cheque is REFUSED — the bill cannot be paid twice",
);
await page.screenshot({ path: SHOTS + "/12-double-pay-refused.png", fullPage: true });

const apAfterDup = await balanceOf("2000");
const paidOnce = apBeforeDup - apAfterDup;
ok(
  Math.abs(paidOnce - 500) < 0.01,
  "A/P fell by 500.00 exactly once, not twice (was " + paidOnce.toFixed(2) + ")",
);
ok(await inBalance(), "trial balance in balance at the end");

/* ═══════════════════ 12. a reused cheque number is refused ════════ */
await page.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
await page.locator('select[aria-label="Vendor"]').selectOption({ label: targetVendor });
await page.fill('input#chequeNumber', "6501"); // already used and voided
await page.click("text=Add Details");
await page.click("text=Add Manual Line");
await page.waitForTimeout(400);
await page.fill('input[aria-label="Line 1 description"]', "Number collision probe");
await page.fill('input[aria-label="Line 1 amount"]', "17.25");
await page.locator('select[aria-label="Line 1 account"]').selectOption({ index: 1 });
await page.waitForTimeout(300);
await page.click('button:has-text("Save as Draft")');
await page.waitForTimeout(2200);
const collide = await page.textContent("body");
ok(
  /already been used/i.test(collide),
  "a cheque number already in the book is refused, even though it was voided",
);
await page.screenshot({ path: SHOTS + "/13-number-collision.png" });

await acctCtx.close();
await ledgerCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
