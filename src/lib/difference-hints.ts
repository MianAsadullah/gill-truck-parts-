/**
 * Two arithmetic facts about a non-zero difference, shared by the bank
 * reconciliation and the general journal.
 *
 * They live here rather than in either caller because they are the *rule*,
 * not the wording, and a rule with two copies is a rule that will have two
 * behaviours eventually — which is precisely how the warranty credit came to
 * post its tax to a different account from the sale that created it.
 * Each caller writes its own sentence around these.
 */

/**
 * Swapping two digits of a number always leaves a multiple of 9: 54 for 45
 * is out by 9, 1,200 for 2,100 by 900. So a difference that divides by 9 is
 * the signature of a transposition.
 *
 * Compared in whole cents — 0.09 is a transposition of 0.90 and must count,
 * and floating point cannot be asked about divisibility directly.
 */
export function looksTransposed(difference: number): boolean {
  const cents = Math.round(Math.abs(difference) * 100);
  if (cents === 0) return false;
  return cents % 9 === 0;
}

/**
 * The amount that, entered on the wrong side, produces exactly this
 * difference. One figure counted as a debit instead of a credit is out by
 * twice itself, so the candidate is half the difference.
 *
 * The difference must be an EVEN number of cents. An odd one — 0.01, 0.07 —
 * has no wrong-side explanation at all, because the line producing it would
 * have to be half a cent, and no such amount exists. Offering "a line of
 * 0.01 on the wrong side would do this" for a 0.01 difference is simply
 * false: that line would put it out by 0.02. Rounding the half instead of
 * refusing it is what made that claim, and it sent whoever read it looking
 * for a line that cannot be there.
 */
export function wrongSideAmount(difference: number): number | null {
  const cents = Math.round(Math.abs(difference) * 100);
  if (cents < 2 || cents % 2 !== 0) return null;
  return cents / 2 / 100;
}
