/**
 * Spelling an amount out in words for the PAY line of a cheque.
 *
 * This is the one field on a cheque that a bank treats as authoritative when
 * it disagrees with the numeric box, so it is worth getting exactly right and
 * worth keeping as a pure function with no I/O: it is unit-testable, and the
 * same input always prints the same words.
 *
 * Conventions follow ordinary North American cheque practice:
 *   1234.05  -> "One Thousand Two Hundred Thirty-Four and 05/100 Dollars"
 *   0.00     -> "Zero and 00/100 Dollars"
 *   -5       -> rejected; a cheque cannot be written for a negative amount
 */

const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
  "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen",
  "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];

const TENS = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty",
  "Ninety",
];

/** Short scale, which is what both US and Canadian cheques use. */
const SCALES = ["", "Thousand", "Million", "Billion", "Trillion"];

/**
 * Currency names for the words line. A cheque says "Dollars", not "USD".
 * Unknown codes fall back to the code itself, which is better than printing
 * the wrong currency's name.
 */
const CURRENCY_WORDS: Record<string, { major: string; minor: string }> = {
  USD: { major: "Dollars", minor: "Cents" },
  CAD: { major: "Dollars", minor: "Cents" },
  AUD: { major: "Dollars", minor: "Cents" },
  NZD: { major: "Dollars", minor: "Cents" },
  EUR: { major: "Euros", minor: "Cents" },
  GBP: { major: "Pounds", minor: "Pence" },
  INR: { major: "Rupees", minor: "Paise" },
};

/** 0-999 -> "One Hundred Twenty-Three". Returns "" for 0. */
function underThousand(n: number): string {
  if (n === 0) return "";

  const out: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;

  if (hundreds > 0) {
    out.push(ONES[hundreds], "Hundred");
  }

  if (rest > 0) {
    if (rest < 20) {
      out.push(ONES[rest]);
    } else {
      const tens = Math.floor(rest / 10);
      const ones = rest % 10;
      // "Forty-Two", hyphenated, which is the form banks expect.
      out.push(ones > 0 ? TENS[tens] + "-" + ONES[ones] : TENS[tens]);
    }
  }

  return out.join(" ");
}

/**
 * Whole number to words. Handles up to just under one quadrillion, which is
 * far beyond any cheque this system will cut but costs nothing to support.
 */
export function wholeNumberToWords(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError("Cannot spell a non-finite number.");
  }
  const n = Math.floor(Math.abs(value));
  if (n === 0) return ONES[0];

  // Split into 3-digit groups, least significant first.
  const groups: number[] = [];
  let remaining = n;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  if (groups.length > SCALES.length) {
    throw new RangeError("Amount is too large to spell out.");
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const words = underThousand(g);
    parts.push(i > 0 ? words + " " + SCALES[i] : words);
  }

  return parts.join(" ");
}

export interface AmountInWordsOptions {
  /** ISO code; decides "Dollars" vs "Pounds". Defaults to USD. */
  currency?: string;
  /**
   * Cheques conventionally print the fraction as "45/100" rather than
   * "Forty-Five Cents". Set false to spell the cents out instead.
   */
  fractionAsDigits?: boolean;
}

/**
 * The full PAY line.
 *
 * Rounds to two decimals first, so 10.005 prints as "Ten and 01/100" rather
 * than silently disagreeing with the numeric box beside it.
 */
export function amountInWords(
  amount: number,
  options: AmountInWordsOptions = {},
): string {
  const { currency = "USD", fractionAsDigits = true } = options;

  if (!Number.isFinite(amount)) {
    throw new RangeError("Cannot spell a non-finite amount.");
  }
  if (amount < 0) {
    throw new RangeError("A cheque cannot be written for a negative amount.");
  }

  // Work in integer cents to dodge binary-float drift: 1.1 + 2.2 problems
  // have no business anywhere near a printed cheque.
  const cents = Math.round(amount * 100);
  const major = Math.floor(cents / 100);
  const minor = cents % 100;

  const names = CURRENCY_WORDS[currency.toUpperCase()] ?? {
    major: currency.toUpperCase(),
    minor: "",
  };

  const majorWords = wholeNumberToWords(major);

  if (fractionAsDigits) {
    return (
      majorWords +
      " and " +
      String(minor).padStart(2, "0") +
      "/100 " +
      names.major
    );
  }

  if (minor === 0) return majorWords + " " + names.major + " Exactly";
  return (
    majorWords +
    " " +
    names.major +
    " and " +
    wholeNumberToWords(minor) +
    " " +
    names.minor
  );
}

/**
 * Trailing rule used on printed cheques to fill the empty space after the
 * words, so nobody can append to the line. Purely cosmetic, but its absence
 * is the kind of detail that makes a printed cheque look fake.
 */
export function wordsFillRule(words: string, targetLength = 85): string {
  const padding = targetLength - words.length;
  if (padding <= 2) return "";
  return " " + "*".repeat(Math.min(padding, 40));
}
