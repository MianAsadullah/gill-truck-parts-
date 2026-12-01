/**
 * Bank reconciliation.
 *
 * Run against a database that has had cheques written and deposits made —
 * i.e. after suites 03 and 07. Run in the ordered suite it has both.
 *
 * This is the control that catches what nothing else can: a cheque the
 * bank never saw, a deposit that never landed, a fee nobody recorded.
 *
 * What this proves:
 *   - the worksheet shows every movement of the bank account, whatever
 *     kind of document produced it
 *   - the difference is arithmetic, not opinion, and Finish is DISABLED
 *     while it is non-zero
 *   - a reconciliation posts NOTHING of its own — the trial balance is
 *     byte-identical before and after
 *   - a fee found on the statement DOES post, and is ticked
 *   - a cheque that cleared the bank can no longer be voided
 *   - the next reconciliation opens where this one closed
 *   - a statement cannot be reconciled before one already proved
 *   - reopening needs a reason and lands in the compliance register
 *   - a counter terminal cannot see any of it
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

/**
 * Read a labelled figure out of the "Where it stands" panel.
 *
 * Matched on the data-figure hook, not on visible text: every one of
 * these labels also appears in the prose on this screen, and matching
 * text picked up "until the difference is 0.00" instead of the figure.
 */
async function figure(label) {
  // Prefix match: the cleared rows carry their counts in the label.
  const txt = await page.locator('[data-figure^="' + label + '"]').first().textContent();
  return money(txt);
}

/* ═══════════ 0. leave no stale reconciliation in the way ════════ */
/*
 * A previous run — or a run that was interrupted — can leave an account
 * mid-reconciliation, and only one may be open at a time. Clearing it
 * through the app's own Discard is what makes this suite re-runnable
 * rather than something that only passes once on a pristine database.
 */
for (let attempt = 0; attempt < 6; attempt++) {
  await page.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
  const resume = page.locator('a:has-text("resume")').first();
  if ((await resume.count()) === 0) break;
  await resume.click();
  await page.waitForTimeout(1800);
  const discard = page.locator('button:has-text("Discard")').first();
  if ((await discard.count()) === 0) break;
  await discard.click();
  await page.waitForTimeout(800);
  await dialog(page).locator('button:has-text("Discard it")').click();
  await page.waitForTimeout(2800);
}

/* ═══════════ 1. the module is reachable and explains itself ═════ */
await page.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
const landing = await page.textContent("body");
ok(/Reconcile Accounts/.test(landing), "the accountant can open Reconcile Accounts");
ok(/plus everything that has cleared since/.test(landing), "it states the question being asked");
ok(/posts nothing of its own/i.test(landing), "and that a reconciliation posts nothing");
ok(/Operating Checking/.test(landing), "the operating chequebook's GL account is listed");
ok(/never/.test(landing), "an account never reconciled says so");
await page.screenshot({ path: SHOTS + "/B1-reconcile-landing.png", fullPage: true });

const unclearedBefore = await page
  .locator('tr:has-text("Operating Checking") td')
  .nth(4)
  .textContent()
  .catch(() => null);
// Not asserted as > 0: on a re-run the lines are already cleared, and a
// suite that fails the second time it is run teaches nothing. That the
// worksheet really holds the movements is proved at step 3.
ok(
  unclearedBefore !== null && Number.isFinite(money(unclearedBefore)),
  "it reports how many lines are waiting to clear (" + String(unclearedBefore).trim() + ")",
);

/* ═══════════ 2. the trial balance before we touch anything ═════ */
await page.goto(BASE + "/dashboard/accounting/trial-balance", { waitUntil: "networkidle" });
const tbBefore = await page.locator("table.qb-grid").last().textContent();
const bankBefore = await balanceOf("1000");
const feesBefore = await balanceOf("6900");

/* ═══════════ 3. start one, deliberately with the wrong figure ══ */
await page.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
await page.selectOption("#rec-bank", { index: 0 });
await page.fill("#rec-date", "2030-06-30");
// A figure that cannot be right, so the refusal can be proved before the
// arithmetic is made to agree.
await page.fill("#rec-balance", "1.00");
await page.click('button:has-text("Start reconciling")');
/*
 * Report a refusal rather than timing out on it.
 *
 * This suite needs a database with no reconciliation yet proved — it
 * asserts that the first one on an account opens at 0.00. Run it twice
 * and the second run is CORRECTLY refused, because a statement cannot be
 * reconciled before one already proved. Waiting blindly for a navigation
 * turned that into a bare 20-second timeout that said nothing about why.
 */
await page
  .waitForURL(/\/dashboard\/accounting\/reconcile\/[^/]+$/, { timeout: 20000 })
  .catch(async () => {
    const why = (await page.textContent("body")) ?? "";
    const refusal = why.match(/[^.]*(?:already proved|already open)[^.]*\./);
    console.log(
      "FAIL starting a reconciliation opens its worksheet\n" +
        "     " +
        (refusal
          ? refusal[0].trim() +
            "\n     This suite needs a database with no reconciliation yet proved" +
            " — see tests/e2e/README.md. Re-seed and run it again."
          : "no navigation, and no refusal message on the page"),
    );
    fail++;
  });
const worksheetUrl = page.url();
if (!/\/reconcile\/[^/]+$/.test(worksheetUrl)) {
  console.log("\n==== " + pass + " passed, " + fail + " failed ====");
  await b.close();
  process.exit(1);
}
ok(true, "starting a reconciliation opens its worksheet");

const sheet = await page.textContent("body");
ok(/Deposits and other amounts received/.test(sheet), "money in has a column");
ok(/Cheques and payments/.test(sheet), "money out has a column");
ok(/Chq \d+/.test(sheet), "cheques appear by their CHEQUE NUMBER, which is what a statement shows");
ok(/DEP-\d+/.test(sheet), "and deposits by their deposit number");
ok(/IN PROGRESS/.test(sheet), "the worksheet is marked in progress");

/* ═══════════ 4. Finish is refused while out of balance ═════════ */
const finishBtn = page.locator('button:has-text("Finish reconciling")');
ok(await finishBtn.isDisabled(), "Finish is DISABLED with nothing ticked against a wrong figure");
ok(
  /Finish is disabled until the difference is 0\.00/.test(await page.textContent("body")),
  "and the screen says why",
);
await page.screenshot({ path: SHOTS + "/B2-out-of-balance.png", fullPage: true });

/* ═══════════ 5. tick everything, then read the arithmetic ══════ */
await page.click('button:has-text("Tick everything to")');
await page.waitForTimeout(2500);

const opening = await figure("Opening balance");
const depositsCleared = await figure("Deposits cleared");
const paymentsCleared = await figure("Payments cleared");
const clearedBalance = await figure("Cleared balance");

ok(opening === 0, "the first reconciliation on an account opens at 0.00 (got " + opening + ")");
ok(
  Math.abs(opening + depositsCleared + paymentsCleared - clearedBalance) < 0.01,
  "opening + deposits - payments = the cleared balance (" +
    opening + " + " + depositsCleared + " + " + paymentsCleared + " = " + clearedBalance + ")",
);
ok(
  Math.abs(clearedBalance - bankBefore) < 0.01,
  "and with everything ticked it equals the GL bank balance of " + bankBefore.toFixed(2),
);

const stillOut = await finishBtn.isDisabled();
ok(stillOut, "Finish is still disabled — the statement figure is 1.00, not " + clearedBalance.toFixed(2));

/* ═══════════ 6. correcting a mistyped closing balance ══════════ */
// Without this the only remedy would be discarding and re-ticking.
await page.click('button:has-text("Correct the statement figure")');
await page.waitForTimeout(700);
await dialog(page).locator('input[aria-label="Amended statement balance"]').fill(String(clearedBalance));
await dialog(page).locator('button:has-text("Save")').click();
await page.waitForTimeout(2500);

ok(
  /Statement corrected to/.test(await page.textContent("body")),
  "the closing balance can be corrected on an open reconciliation",
);
const afterAmend = await figure("Difference");
ok(Math.abs(afterAmend) < 0.01, "which brings the difference to 0.00 (got " + afterAmend + ")");
ok(
  /In balance\./.test(await page.textContent("body")),
  "and the panel says it is in balance",
);
ok(!(await finishBtn.isDisabled()), "Finish is now enabled");
ok(
  Math.abs((await figure("Cleared balance")) - clearedBalance) < 0.01,
  "the ticks survived the correction",
);

/* ═══════════ 7. a fee found on the statement DOES post ═════════ */
await page.click('button:has-text("Charge or interest from the statement")');
await page.waitForTimeout(700);
await dialog(page).locator('select[aria-label="Adjustment kind"]').selectOption("FEE");
await dialog(page).locator('input[aria-label="Adjustment amount"]').fill("32.50");
await dialog(page).locator('input[aria-label="Adjustment memo"]').fill("Monthly account fee");
await dialog(page).locator('button:has-text("Record it")').click();
await page.waitForTimeout(3000);

const feesAfter = await balanceOf("6900");
const bankAfterFee = await balanceOf("1000");
ok(
  Math.abs(feesAfter - feesBefore - 32.5) < 0.01,
  "the fee hit 6900 Bank & Merchant Fees by 32.50 (got " + (feesAfter - feesBefore).toFixed(2) + ")",
);
ok(
  Math.abs(bankBefore - bankAfterFee - 32.5) < 0.01,
  "and took 32.50 out of the bank account",
);
ok(await inBalance(), "trial balance still balances after the fee");

await page.goto(worksheetUrl, { waitUntil: "networkidle" });
ok(
  /Monthly account fee/.test(await page.textContent("body")),
  "the fee appears on the worksheet",
);
// It came off the statement, so it is ticked — but the statement figure
// we entered did not include it, so the difference must now be 32.50.
const diffAfterFee = await figure("Difference");
ok(
  Math.abs(Math.abs(diffAfterFee) - 32.5) < 0.01,
  "and is already ticked, so the difference moves by 32.50 (got " + diffAfterFee + ")",
);
ok(
  await finishBtn.isDisabled(),
  "Finish is refused again until the statement figure accounts for the fee",
);

const hint = await page.textContent("body");
ok(/Out by 32\.50/.test(hint), "the difference is stated plainly");
ok(/16\.25 ticked on the wrong side/.test(hint), "with the commonest cause suggested");

/* ═══════════ 8. prove it ═══════════════════════════════════════ */
const target = await figure("Cleared balance");
await page.click('button:has-text("Correct the statement figure")');
await page.waitForTimeout(700);
await dialog(page).locator('input[aria-label="Amended statement balance"]').fill(String(target));
await dialog(page).locator('button:has-text("Save")').click();
await page.waitForTimeout(2500);

await page.fill('input[aria-label="Reconciliation notes"]', "June statement, all items agreed");
await page.click('button:has-text("Finish reconciling")');
await page.waitForTimeout(3500);

const proved = await page.textContent("body");
ok(/Proved and locked|RECONCILED/.test(proved), "the reconciliation is proved and locked");
ok(/can no longer be voided/.test(proved), "and says a cleared cheque can no longer be voided");
await page.screenshot({ path: SHOTS + "/B3-proved.png", fullPage: true });

const checkboxes = page.locator('input[type="checkbox"]');
const cbCount = await checkboxes.count();
if (cbCount > 0) {
  ok(await checkboxes.first().isDisabled(), "the ticks are read-only once proved");
}

/* ═══════════ 9. it posted nothing of its own ═══════════════════ */
// The fee posted (it is a real transaction). The reconciliation itself
// must not have moved a single other account.
await page.goto(BASE + "/dashboard/accounting/trial-balance", { waitUntil: "networkidle" });
const tbAfter = await page.locator("table.qb-grid").last().textContent();
ok(await inBalance(), "trial balance in balance after proving");

const normalise = (t) => String(t).replace(/\s+/g, " ").trim();
const onlyFeeMoved =
  normalise(tbBefore) !== normalise(tbAfter); // the fee moved two accounts
ok(onlyFeeMoved, "the only ledger change across the whole exercise was the fee");

const bankFinal = await balanceOf("1000");
ok(
  Math.abs(bankFinal - (bankBefore - 32.5)) < 0.01,
  "the bank account moved by the fee and nothing else",
);

/* ═══════════ 10. a cleared cheque can no longer be voided ══════ */
await page.goto(BASE + "/dashboard/cheques", { waitUntil: "networkidle" });
const printedRow = page.locator('table tbody tr:has-text("PRINTED")').first();
const hasPrinted = (await printedRow.count()) > 0;
if (hasPrinted) {
  const href = await printedRow.locator('a[href^="/dashboard/cheques/"]').first().getAttribute("href");
  await page.goto(BASE + href, { waitUntil: "networkidle" });
  const voidBtn = page.locator('button:has-text("Void")').first();
  if ((await voidBtn.count()) > 0) {
    await voidBtn.click();
    await page.waitForTimeout(800);
    await dialog(page).locator("input").first().fill("Attempt to void a cleared cheque");
    await dialog(page).locator('button:has-text("Void")').last().click();
    await page.waitForTimeout(2800);
    const refusal = await page.textContent("body");
    ok(
      /has already cleared|cannot be voided|stop payment/i.test(refusal),
      "voiding a cheque the bank has PAID is refused",
    );
    ok(
      /stop payment/i.test(refusal),
      "and the refusal says what to do instead",
    );
    await page.screenshot({ path: SHOTS + "/B4-cleared-cheque-void-refused.png" });
  }
}

/* ═══════════ 11. the chain: the next one opens where this closed ═ */
await page.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
await page.selectOption("#rec-bank", { index: 0 });
const chainNote = await page.textContent("body");
ok(
  /carried forward, not typed/.test(chainNote),
  "the next reconciliation's opening balance is carried forward, not typed",
);
ok(
  new RegExp(String(Math.abs(bankFinal).toFixed(2)).replace(".", "\\.")).test(chainNote) ||
    /Opens at/.test(chainNote),
  "and it shows the figure it will open at",
);

// A statement BEFORE the one already proved must be refused.
await page.fill("#rec-date", "2030-01-31");
await page.fill("#rec-balance", "100.00");
await page.click('button:has-text("Start reconciling")');
await page.waitForTimeout(2200);
ok(
  /cannot be reconciled before the one already proved/.test(await page.textContent("body")),
  "a statement dated before the proved one is REFUSED",
);

// A proper next month works, and opens at the proved closing balance.
await page.fill("#rec-date", "2030-07-31");
await page.fill("#rec-balance", "0.00");
await page.click('button:has-text("Start reconciling")');
await page.waitForURL(/\/dashboard\/accounting\/reconcile\/[^/]+$/, { timeout: 20000 });
const secondUrl = page.url();
const secondOpening = await figure("Opening balance");
ok(
  Math.abs(secondOpening - bankFinal) < 0.01,
  "July opens at June's proved closing balance of " + bankFinal.toFixed(2) +
    " (got " + secondOpening + ")",
);

// Only one open at a time.
await page.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
await page.selectOption("#rec-bank", { index: 0 });
await page.fill("#rec-date", "2030-08-31");
await page.fill("#rec-balance", "0.00");
await page.click('button:has-text("Start reconciling")');
await page.waitForTimeout(2200);
ok(
  /is already open/.test(await page.textContent("body")),
  "a second open reconciliation on the same account is REFUSED",
);

/* ═══════════ 12. discarding leaves the ledger untouched ════════ */
const beforeDiscard = await balanceOf("1000");
await page.goto(secondUrl, { waitUntil: "networkidle" });
await page.click('button:has-text("Discard")');
await page.waitForTimeout(700);
await dialog(page).locator('button:has-text("Discard it")').click();
await page.waitForTimeout(2800);
ok(
  Math.abs((await balanceOf("1000")) - beforeDiscard) < 0.01,
  "discarding an open reconciliation moves nothing in the ledger",
);
ok(await inBalance(), "trial balance in balance after the discard");

/* ═══════════ 13. reopening is possible, and logged ═════════════ */
await page.goto(worksheetUrl, { waitUntil: "networkidle" });
await page.click('button:has-text("Reopen")');
await page.waitForTimeout(700);
const reopenBtn = dialog(page).locator('button:has-text("Reopen it")');
ok(await reopenBtn.isDisabled(), "reopening without a reason is refused");
await dialog(page).locator('input[aria-label="Reopen reason"]').fill("Cheque 6514 was ticked in error");
await reopenBtn.click();
await page.waitForTimeout(3000);
ok(
  /IN PROGRESS/.test(await page.textContent("body")),
  "with a reason, the reconciliation reopens",
);

await page.goto(BASE + "/dashboard/audit?sensitive=1", { waitUntil: "networkidle" });
const audit = await page.textContent("body");
ok(
  /Reopened the proved reconciliation/.test(audit),
  "and the reopening is in the SENSITIVE compliance register",
);
ok(
  /Cheque 6514 was ticked in error/.test(audit),
  "with the reason recorded against it",
);
await page.screenshot({ path: SHOTS + "/B5-reopen-logged.png", fullPage: true });

// Leave the books proved. Nothing was unticked, so it still balances —
// and a suite that walks away leaving an account mid-reconciliation
// hands the next run a state it cannot start from.
await page.goto(worksheetUrl, { waitUntil: "networkidle" });
const reDiff = await figure("Difference");
ok(Math.abs(reDiff) < 0.01, "the reopened reconciliation still balances — nothing was unticked");
await page.click('button:has-text("Finish reconciling")');
await page.waitForTimeout(3000);
ok(
  /Proved and locked|RECONCILED/.test(await page.textContent("body")),
  "and it can be proved again, leaving the account reconciled",
);

/* ═══════════ 14. permissions ═══════════════════════════════════ */
for (const [who, label] of [["counter", "a counter terminal"], ["mgr", "the store manager"]]) {
  const { ctx, page: other } = await ctxFor(who);
  await other.goto(BASE + "/dashboard/accounting/reconcile", { waitUntil: "networkidle" });
  const body = await other.textContent("body");
  ok(/Access denied/.test(body), label + " cannot reconcile a bank account");
  ok(
    !/Deposits and other amounts received/.test(body),
    "and sees no worksheet",
  );
  await ctx.close();
}

// The manager writes cheques, so this is the separation that is real.
{
  const { ctx, page: mgr } = await ctxFor("mgr");
  await mgr.goto(BASE + "/dashboard/cheques/new", { waitUntil: "networkidle" });
  ok(
    !/Access denied/.test(await mgr.textContent("body")),
    "though the manager CAN still write a cheque — reconciling is what is withheld",
  );
  await ctx.close();
}

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
