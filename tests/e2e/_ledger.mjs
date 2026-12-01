/**
 * Reading account balances off the trial balance, for the e2e suites.
 *
 * Shared because getting this wrong is silent. Two traps have already been
 * hit in this suite, and both looked like a passing test:
 *
 *  1. A MANAGER has no `accounting.view_gl`. Reading the trial balance as
 *     one returns "Access denied", every balance comes back zero, and
 *     every delta assertion compares zero against zero and passes.
 *
 *  2. The report shows a NEGATIVE balance in the opposite column rather
 *     than with a minus sign — Accounts Payable at -165 appears as
 *     "165.00" under Debit, because that is how a trial balance is
 *     presented. Reading the number without the column means a liability
 *     that has gone into debit reads as a credit of the same size.
 *
 * So `balanceOf` returns the balance in the account's OWN normal
 * direction, signed: a liability sitting in the debit column comes back
 * negative, which is what "the supplier owes us" actually means.
 */

const money = (s) => Number(String(s).replace(/[^0-9.-]/g, ""));

/**
 * Normal balance side, from the account number. This chart follows the
 * usual convention: 1xxx assets and 5xxx/6xxx expenses are debit-normal;
 * 2xxx liabilities, 3xxx equity and 4xxx income are credit-normal.
 */
function isDebitNormal(number) {
  const first = String(number).trim()[0];
  return first === "1" || first === "5" || first === "6";
}

/**
 * Build the balance readers against a page that is signed in as someone
 * who can actually see the ledger — an accountant or an admin.
 */
/**
 * Read a figure that may be in ACCOUNTING format.
 *
 * `formatAccounting` renders a negative in parentheses — "(1,240.25)" —
 * with no minus sign anywhere, which is correct for a financial statement
 * and silently wrong for the obvious parser. A regex that strips
 * everything but digits and a dot turns a 1,240.25 loss into a 1,240.25
 * profit, and the assertion that catches it is not the one about the sign:
 * it is some later assertion about a delta, which fails by twice the
 * figure for no visible reason.
 *
 * That is the third version of this trap in this suite. The two in the
 * docstring above are about the trial balance's columns; this one is about
 * the brackets. Use this for anything rendered with `formatAccounting`:
 * the two statements, and the chart of accounts' balance column.
 */
export function parseAccounting(text) {
  const t = String(text).trim();
  const negative = /^\(.*\)$/.test(t) || t.startsWith("-");
  const digits = Number(t.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(digits)) return NaN;
  return negative ? -digits : digits;
}

/**
 * Follow a link by its href instead of clicking and hoping.
 *
 * `await locator.click(); await page.waitForLoadState("networkidle")` can
 * resolve against the page STILL ON SCREEN, before the click's navigation
 * has begun — so the assertions afterwards read the old document and fail
 * for reasons that have nothing to do with what is being tested. It passes
 * most of the time, which is what makes it expensive: it fails later, in a
 * different assertion, on a different machine.
 *
 * This has now been the cause of three separate false failures in this
 * directory, so it lives here rather than being fixed locally a fourth
 * time.
 */
export async function followLink(page, BASE, locator) {
  const href = await locator.getAttribute("href");
  if (!href) throw new Error("followLink: that element has no href");
  await page.goto(href.startsWith("http") ? href : BASE + href, {
    waitUntil: "networkidle",
  });
  return href;
}

export function ledgerReader(page, BASE) {
  async function rows() {
    await page.goto(BASE + "/dashboard/accounting/trial-balance", {
      waitUntil: "networkidle",
    });
    const body = await page.textContent("body");
    if (/Access denied/i.test(body)) {
      throw new Error(
        "ledgerReader: this session cannot see the trial balance. Use an " +
          "accountant or admin context — otherwise every balance reads as " +
          "zero and the assertions silently pass.",
      );
    }
    return page.$$eval("table tbody tr", (trs) =>
      trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => td.textContent.trim())),
    );
  }

  /** Signed balance in the account's own normal direction; 0 if absent. */
  async function balanceOf(number) {
    const found = (await rows()).find((r) => r[0] && r[0].startsWith(number));
    if (!found) return 0;
    const dr = money(found[2]);
    const cr = money(found[3]);
    // The report puts the balance in whichever column it belongs to. A
    // figure in the "wrong" column for this account type is a negative
    // balance in that account's own terms.
    if (isDebitNormal(number)) return dr !== 0 ? dr : -cr;
    return cr !== 0 ? cr : -dr;
  }

  async function inBalance() {
    await page.goto(BASE + "/dashboard/accounting/trial-balance", {
      waitUntil: "networkidle",
    });
    return /In balance/i.test(await page.textContent("body"));
  }

  return { balanceOf, inBalance };
}
