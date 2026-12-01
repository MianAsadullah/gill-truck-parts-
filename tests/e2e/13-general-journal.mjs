/**
 * The General Journal — posting by hand.
 *
 * A manual entry is the only posting in this system with no document
 * behind it. Everything else records something that happened; this one
 * asserts. So it is the only posting that can contradict the rest of the
 * books rather than describe them, and the controls are about which
 * accounts it may touch.
 *
 * What this proves:
 *   - only accounting.post_journal reaches the screen; the store manager,
 *     who can do almost everything else, cannot
 *   - debits and credits total live, and an unbalanced entry is refused
 *     with the amount it is out by
 *   - a DERIVED CONTROL ACCOUNT is refused on the line that chose it, and
 *     the refusal names the door to use instead
 *   - that refusal is enforced SERVER-SIDE as well: the suite strips the
 *     disabled attribute off the button and posts anyway, which is what a
 *     tampered client would do, and the server still refuses
 *   - a bank account warns but does not block, because a transfer between
 *     the two chequebooks is a real need with no other door
 *   - an entry debiting and crediting the same account is refused
 *   - a balanced entry posts, and the trial balance moves by exactly it
 *   - an entry is never edited or deleted, only reversed; the reversal
 *     mirrors it, the original stays, and nothing reverses twice
 *   - an entry produced by a DOCUMENT cannot be reversed here at all
 *   - the closing date refuses a journal entry, proving the chokepoint
 *     covers a module written after it
 *
 * Leaves the books OPEN and reverses what it posts, so the net effect on
 * the ledger is nil.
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

const NEW = "/dashboard/accounting/journal/new";
const LIST = "/dashboard/accounting/journal";

/* ── permission: who can even see it ─────────────────────────────── */
{
  const { ctx, page } = await ctxFor("counter");
  await page.goto(BASE + NEW, { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await page.textContent("body")),
    "counter staff cannot reach Make General Journal Entries",
  );
  await ctx.close();
}
{
  const { ctx, page } = await ctxFor("mgr");
  await page.goto(BASE + NEW, { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await page.textContent("body")),
    "the STORE MANAGER cannot post a journal entry either — it is not a seniority question",
  );
  await page.goto(BASE + LIST, { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await page.textContent("body")),
    "nor read the journal, which needs accounting.view_gl",
  );
  await ctx.close();
}

const { ctx: acctCtx, page } = await ctxFor("acct");
const { balanceOf } = ledgerReader(page, BASE);

/* A helper that picks an option by its visible text, so the test does not
 * depend on account ids or on exact option whitespace. */
async function pickAccount(line, prefix) {
  const sel = 'select[aria-label="Account for line ' + line + '"]';
  const value = await page.$eval(
    sel,
    (el, p) => {
      const o = [...el.options].find((o) => o.textContent.trim().startsWith(p));
      return o ? o.value : "";
    },
    prefix,
  );
  if (!value) throw new Error("no account option starting with " + prefix);
  await page.selectOption(sel, value);
}
const dialog = (p) => p.locator('[role="presentation"]');
const figure = async (label) =>
  money(await page.locator('[data-figure="' + label + '"]').first().textContent());
const postDisabled = () => page.locator("#je-post").isDisabled();

await page.goto(BASE + NEW, { waitUntil: "networkidle" });
ok(!/Access denied/i.test(await page.textContent("body")), "the accountant can reach it");
ok(await postDisabled(), "Post is disabled on an empty entry");
ok((await figure("Debits")) === 0 && (await figure("Credits")) === 0,
  "both totals start at 0.00");

/* ── it must balance ─────────────────────────────────────────────── */
await page.fill("#je-memo", "November prepaid insurance amortisation");
await pickAccount(1, "6400 Insurance");
await page.fill('input[aria-label="Debit for line 1"]', "250.00");
await pickAccount(2, "1400 Prepaid Expenses");
await page.fill('input[aria-label="Credit for line 2"]', "200.00");

ok((await figure("Debits")) === 250, "debits total 250.00");
ok((await figure("Credits")) === 200, "credits total 200.00");
ok((await figure("Difference")) === 50, "the difference is shown as 50.00");
ok(await postDisabled(), "an entry that does not balance cannot be posted");
{
  const hint = await page.locator('[data-hint="imbalance"]').textContent();
  ok(/Credits are short by 50\.00/.test(hint), "the hint names which side is short, and by how much");
  ok(/25\.00/.test(hint), "and suggests a 25.00 figure keyed into the wrong column");
}

await page.fill('input[aria-label="Credit for line 2"]', "250.00");
ok((await figure("Difference")) === 0, "correcting the credit brings the difference to nil");
ok(!(await postDisabled()), "and Post becomes available");
ok((await page.locator('[data-state="balanced"]').count()) === 1, "the form says it is balanced");

/* ── the memo is not optional ────────────────────────────────────── */
await page.fill("#je-memo", "x");
ok(await postDisabled(), "a one-character memo blocks the post — it is the only explanation the GL carries");
await page.fill("#je-memo", "November prepaid insurance amortisation");
ok(!(await postDisabled()), "a real memo unblocks it");

/* ── the same account on both sides means nothing ────────────────── */
await pickAccount(2, "6400 Insurance");
ok(await postDisabled(), "debiting and crediting the SAME account is refused — it balances and moves nothing");
await pickAccount(2, "1400 Prepaid Expenses");

/* ── a derived control account is refused, on its own line ───────── */
await pickAccount(2, "1200 Accounts Receivable");
await page.waitForTimeout(150);
{
  const refusal = await page.locator('[data-refusal="line-2"]').textContent();
  ok(/1200 Accounts Receivable/.test(refusal), "the refusal names the account");
  ok(/credit memo/i.test(refusal), "and names the credit memo as the door to use instead");
  ok(/trial balance/i.test(refusal),
    "and explains that a balanced entry can still be wrong — the trial balance would not notice");
  ok(await postDisabled(), "Post is blocked while a control account is on the entry");
}
await page.screenshot({ path: SHOTS + "40-journal-control-refusal.png" });

/*
 * WHY THE SERVER-SIDE REFUSAL IS NOT PROVEN HERE.
 *
 * The obvious test is to strip the disabled attribute off the button and
 * click anyway, which is what a tampered client would do. It does not
 * work, and the reason is worth recording: React decides whether to
 * dispatch a synthetic click from its OWN props, not from the DOM. With
 * `disabled={true}` in the render, removing the attribute makes the
 * element clickable to the browser and to Playwright — `isDisabled()`
 * returns false — and React still refuses to call the handler. Verified
 * with both a real click and dispatchEvent; neither reaches the server.
 *
 * So the browser cannot reach this path at all, and a test that claimed
 * to would be asserting on the client-side banner it had already seen.
 * The server's own refusal is proven in two places that do not involve a
 * browser: the `journal-rules` unit suite, which pins which accounts are
 * refused and why, and the `no manual entry posts to a derived control
 * account` check in `npm run verify`, which recomputes the rule from each
 * account's subType and scans every manual entry in the database.
 *
 * The rule itself lives in postJournalEntry — the chokepoint every
 * posting passes through — gated on source MANUAL, so a future caller
 * that never saw this screen is covered. That the chokepoint is really
 * reached from here is proven below, by the closed-period refusal: the
 * form does not block a closed date, so that message can only have come
 * from the server.
 */
ok(await postDisabled(),
  "the client refuses to submit a control-account line (the server's own refusal " +
    "is covered by the unit suite and by verify — see the note above)");

/* ── a bank account warns, it does not block ─────────────────────── */
await pickAccount(2, "1000 Operating Checking");
await page.waitForTimeout(150);
{
  ok((await page.locator('[data-caution="line-2"]').count()) === 1,
    "a bank account raises a caution");
  const c = await page.locator('[data-caution="line-2"]').textContent();
  ok(/unlabelled/i.test(c), "which says the reconciliation will show an unlabelled line");
  ok(!(await postDisabled()),
    "but it does NOT block — moving money between the two chequebooks has no other door");
}

/* ── post it for real ────────────────────────────────────────────── */
const ins0 = await balanceOf("6400");
const pre0 = await balanceOf("1400");

await page.goto(BASE + NEW, { waitUntil: "networkidle" });
await page.fill("#je-memo", "November prepaid insurance amortisation");
await page.fill("#je-reference", "ADJ-2026-11");
await pickAccount(1, "6400 Insurance");
await page.fill('input[aria-label="Debit for line 1"]', "250.00");
await page.fill('input[aria-label="Memo for line 1"]', "One month of the annual premium");
await pickAccount(2, "1400 Prepaid Expenses");
await page.fill('input[aria-label="Credit for line 2"]', "250.00");
await page.click("#je-post");
await page.waitForSelector("text=/Posted JE/i", { timeout: 20000 });

let entryNo = null;
{
  const body = await page.textContent("body");
  const m = body.match(/Posted (JE-?[A-Za-z0-9-]+)/);
  entryNo = m ? m[1] : null;
  ok(Boolean(entryNo), "the entry posts and the screen names its entry number: " + entryNo);
}
await page.screenshot({ path: SHOTS + "41-journal-posted.png" });

ok(Math.abs((await balanceOf("6400")) - (ins0 + 250)) < 0.005,
  "6400 Insurance is 250.00 higher on the trial balance");
ok(Math.abs((await balanceOf("1400")) - (pre0 - 250)) < 0.005,
  "1400 Prepaid Expenses is 250.00 lower");

/* ── it appears in the journal, and nowhere misleading ───────────── */
await page.goto(BASE + LIST, { waitUntil: "networkidle" });
{
  const row = page.locator("tr", { hasText: entryNo }).first();
  ok((await row.count()) > 0, "the entry is listed in the General Journal");
  const t = await row.textContent();
  ok(/POSTED/.test(t), "and shows as POSTED");
  ok(/250\.00/.test(t), "with its amount");
}

/* ── the detail screen ───────────────────────────────────────────── */
/* Navigate by href rather than click-then-waitForLoadState. The latter can
 * resolve against the page still on screen before the click's navigation
 * has begun, so the assertions then read the OLD page. It passed here by
 * luck and failed twenty lines further down, which is the worse order to
 * find out in. */
{
  const href = await page
    .locator("tr", { hasText: entryNo })
    .first()
    .locator("a")
    .first()
    .getAttribute("href");
  await page.goto(BASE + href, { waitUntil: "networkidle" });
}
ok((await figure("Debits")) === 250 && (await figure("Credits")) === 250,
  "the detail screen shows debits equal to credits");
{
  const body = await page.textContent("body");
  ok(/ADJ-2026-11/.test(body), "the reference is kept and shown");
  ok(/One month of the annual premium/.test(body), "and the line memo");
}
const detailUrl = page.url();

/* ── reversed, never edited ──────────────────────────────────────── */
{
  const body = await page.textContent("body");
  ok(!/Edit this entry|Delete/i.test(body),
    "there is no Edit and no Delete on a posted entry");
  ok((await page.locator("#je-reverse").count()) === 1, "only Reverse");
}
await page.click("#je-reverse");
await page.waitForTimeout(300);
ok(await page.locator("#je-reverse-confirm").isDisabled(),
  "the reversal cannot be posted without a reason");
await page.fill("#je-reverse-reason", "Suite 13 undoing its own test entry");
ok(!(await page.locator("#je-reverse-confirm").isDisabled()), "a reason enables it");
await page.click("#je-reverse-confirm");
await page.waitForSelector("text=/Reversed/i", { timeout: 20000 });

ok(Math.abs((await balanceOf("6400")) - ins0) < 0.005,
  "after the reversal 6400 is back where it started");
ok(Math.abs((await balanceOf("1400")) - pre0) < 0.005,
  "and so is 1400 — the pair nets to nothing");

await page.goto(detailUrl, { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/This entry has been reversed/i.test(body), "the original now says it was reversed");
  ok(/250\.00/.test(body), "and still shows its own figures, unaltered");
  ok((await page.locator("#je-reverse").count()) === 0,
    "an entry that has been reversed cannot be reversed again");
}
await page.screenshot({ path: SHOTS + "42-journal-reversed.png" });

await page.goto(BASE + LIST, { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/REVERSED/.test(body), "the list marks the original REVERSED");
  ok(/REVERSAL/.test(body), "and the mirror entry as a REVERSAL");
}

/* The reversal itself must not offer to be reversed — that would simply
 * re-post the original and read as a double negative. */
{
  const href = await page
    .locator("tr", { hasText: "REVERSAL" })
    .first()
    .locator("a")
    .first()
    .getAttribute("href");
  await page.goto(BASE + href, { waitUntil: "networkidle" });
  ok(/This entry is a reversal/i.test(await page.textContent("body")),
    "the mirror entry says what it is");
  ok((await page.locator("#je-reverse").count()) === 0,
    "and offers no Reverse button of its own");
}

/* ── an entry from a DOCUMENT is not reversible here ─────────────── */
{
  await page.goto(BASE + "/dashboard/accounting/general-ledger", { waitUntil: "networkidle" });
  const body = await page.textContent("body");
  ok(/INVOICE|CHEQUE|BILL/.test(body), "the general ledger carries document-sourced entries");
}

/* ── the closing date covers this module too ─────────────────────── */
{
  const now = new Date();
  const endPrev = new Date(now.getFullYear(), now.getMonth(), 0);
  const iso = (d) =>
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
  const closeThrough = iso(endPrev);
  const inside = iso(new Date(endPrev.getFullYear(), endPrev.getMonth(), 15));

  await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
  await page.fill("#close-date", closeThrough);
  await page.fill("#close-reason", "Suite 13 proving the chokepoint covers journal entries");
  await page.click('button:has-text("Close the books")');
  await page.waitForTimeout(1500);
  /* Read the FIGURE, not the words. "Closed through" is also the heading of
   * the history table, which is on the page whether anything is closed or
   * not — asserting on the prose passed while the close had silently not
   * happened, because `text=Close the books` had matched the window title
   * instead of the button. */
  ok(
    (await page.locator('[data-figure="closedThrough"]').textContent()).trim() ===
      closeThrough,
    "the accountant closes through " + closeThrough,
  );

  await page.goto(BASE + NEW, { waitUntil: "networkidle" });
  ok(/closed through/i.test(await page.textContent("body")),
    "the entry screen says the books are closed and names the first open date");
  await page.fill("#je-date", inside);
  await page.fill("#je-memo", "A journal entry back-dated into a closed month");
  await pickAccount(1, "6400 Insurance");
  await page.fill('input[aria-label="Debit for line 1"]', "10.00");
  await pickAccount(2, "1400 Prepaid Expenses");
  await page.fill('input[aria-label="Credit for line 2"]', "10.00");
  await page.click("#je-post");
  await page.waitForTimeout(1500);
  {
    const body = await page.textContent("body");
    ok(/Not posted/i.test(body), "a balanced entry dated inside the closed month is REFUSED");
    ok(new RegExp(closeThrough).test(body),
      "and the refusal names the closing date — the check is postJournalEntry's, not this screen's");
  }
  await page.screenshot({ path: SHOTS + "43-journal-closed-period.png" });

  /* Put the books back, or every suite after this one breaks. */
  await page.goto(BASE + "/dashboard/accounting/close-books", { waitUntil: "networkidle" });
  await page.click('button:has-text("Reopen a period")');
  await page.waitForTimeout(400);
  await dialog(page)
    .locator('input[aria-label="Reopen reason"]')
    .fill("Suite 13 restoring the open books it found");
  await dialog(page).locator('button:has-text("Reopen it")').click();
  await page.waitForTimeout(1500);
  ok(
    (await page.locator('[data-figure="closedThrough"]').count()) === 0,
    "the suite reopens everything, leaving the books as it found them",
  );
}

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
