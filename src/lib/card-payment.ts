/**
 * Card payments taken on a stand-alone terminal (PAY).
 *
 * The terminal is not connected to this system: the counter keys the amount
 * into the terminal, the terminal prints an approval slip, and the clerk
 * records the sale here with what is on that slip. This file is the rule
 * set for that manual record.
 *
 * THE ONE HARD RULE: a full card number is never stored. Not in the card
 * fields, and not smuggled into a reference or memo by a well-meaning clerk
 * typing "Visa 4111 1111 1111 1111". Keeping card numbers would put the
 * whole database in scope for PCI DSS. So the record keeps brand, last four
 * digits, approval code and the terminal's own reference — enough to find
 * the transaction on the processor's report — and every free-text field on
 * a payment is screened for anything that looks like a real card number.
 */

export const CARD_BRANDS = ["VISA", "MASTERCARD", "AMEX", "DISCOVER", "DEBIT", "OTHER"] as const;
export type CardBrand = (typeof CARD_BRANDS)[number];

export interface CardDetails {
  brand: string;
  last4: string;
  authCode: string;
  terminalRef: string | null;
}

/** Luhn check over a string of digits. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * True when `text` contains a run of 13 to 19 digits (spaces and dashes
 * between them allowed) that passes the Luhn check — i.e. something that is
 * very probably a real card number. A long invoice or cheque number will
 * usually fail Luhn and pass through; that is intended.
 */
export function containsCardNumber(text: string | null | undefined): boolean {
  if (!text) return false;
  const runs = text.match(/\d(?:[ -]?\d){12,22}/g) ?? [];
  for (const run of runs) {
    const digits = run.replace(/[ -]/g, "");
    if (digits.length <= 19) {
      // Test the run as a whole. Testing every shorter slice inside it as
      // well would flag most long reference numbers by chance (each slice
      // has a 1-in-10 chance of passing Luhn).
      if (luhnValid(digits)) return true;
      continue;
    }
    // Longer than any card number: a card may be buried in it, so look for
    // the two common lengths. A reference this long is already unusual.
    for (const len of [16, 15]) {
      for (let start = 0; start + len <= digits.length; start++) {
        if (luhnValid(digits.slice(start, start + len))) return true;
      }
    }
  }
  return false;
}

export const CARD_NUMBER_REFUSAL =
  "That looks like a full card number. Never record one: enter only the last 4 digits and the approval code from the terminal slip.";

/** Field errors for the card details of a manually recorded card payment. */
export function cardDetailErrors(card: CardDetails): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!(CARD_BRANDS as readonly string[]).includes(card.brand)) errors.brand = "Choose the card type";
  if (!/^\d{4}$/.test(card.last4)) errors.last4 = "Enter exactly the last 4 digits";
  const auth = card.authCode.trim();
  if (!/^[A-Za-z0-9]{2,12}$/.test(auth)) errors.authCode = "Enter the approval code printed on the terminal slip";
  const ref = (card.terminalRef ?? "").trim();
  if (ref.length > 40) errors.terminalRef = "Keep the reference under 40 characters";
  if (containsCardNumber(auth)) errors.authCode = CARD_NUMBER_REFUSAL;
  if (containsCardNumber(ref)) errors.terminalRef = CARD_NUMBER_REFUSAL;
  return errors;
}

/** "VISA ••••4242, approval 01234A" — for payment lists and audit lines. */
export function describeCard(card: { brand: string | null; last4: string | null; authCode: string | null }): string {
  if (!card.last4 && !card.authCode) return "";
  return (
    (card.brand ?? "Card") + (card.last4 ? " ••••" + card.last4 : "") + (card.authCode ? ", approval " + card.authCode : "")
  );
}
