/**
 * Manual card payment rules. The rule that must not break: a real card
 * number is caught wherever it is typed, while ordinary references are not.
 */
import { luhnValid, containsCardNumber, cardDetailErrors, describeCard } from "../../src/lib/card-payment";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

// Published test numbers from the card networks; none is a live card.
const VISA = "4111111111111111", MC = "5555555555554444", AMEX = "378282246310005", VISA13 = "4222222222222";

eq([VISA, MC, AMEX, VISA13].map(luhnValid), [true, true, true, true], "network test numbers pass Luhn");
eq(luhnValid("4111111111111112"), false, "one digit off fails");
eq(luhnValid("41111a"), false, "non-digits fail");

eq(containsCardNumber(VISA), true, "bare number");
eq(containsCardNumber("Visa 4111 1111 1111 1111 exp 12/29"), true, "spaced, inside a sentence");
eq(containsCardNumber("4111-1111-1111-1111"), true, "dashed");
eq(containsCardNumber("ref " + AMEX), true, "15-digit Amex");
eq(containsCardNumber(VISA13), true, "13-digit");
eq(containsCardNumber("00" + VISA + "99"), true, "hidden inside a longer run of digits");
eq(containsCardNumber("4111 1111 1111 1112"), false, "16 digits that fail Luhn are not a card");
eq(containsCardNumber("Cheque 000123456"), false, "a cheque number");
eq(containsCardNumber("INV-01042 / PO 778812"), false, "document numbers");
eq(containsCardNumber("555-0100 ext 22"), false, "a phone number");
eq(containsCardNumber("last4 4242 auth 01234A"), false, "last four and approval code");
eq(containsCardNumber(""), false, "empty");
eq(containsCardNumber(null), false, "null");

const good = { brand: "VISA", last4: "4242", authCode: "01234A", terminalRef: "BATCH 12 / 0007" };
eq(cardDetailErrors(good), {}, "a normal slip is accepted");
eq(cardDetailErrors({ ...good, terminalRef: null }), {}, "terminal reference is optional");
eq(Object.keys(cardDetailErrors({ ...good, last4: "424" })), ["last4"], "three digits");
eq(Object.keys(cardDetailErrors({ ...good, last4: VISA })), ["last4"], "a full number in the last-4 box is refused");
eq(Object.keys(cardDetailErrors({ ...good, last4: "42a2" })), ["last4"], "letters in last 4");
eq(Object.keys(cardDetailErrors({ ...good, authCode: "" })), ["authCode"], "approval code required");
eq(Object.keys(cardDetailErrors({ ...good, authCode: "A" })), ["authCode"], "one character is not an approval code");
eq(Object.keys(cardDetailErrors({ ...good, brand: "BITCOIN" })), ["brand"], "unknown card type");
eq(cardDetailErrors({ ...good, terminalRef: "card " + MC }).terminalRef?.includes("full card number"), true, "card number in the reference is refused");
eq(Object.keys(cardDetailErrors({ ...good, terminalRef: "x".repeat(41) })), ["terminalRef"], "reference too long");

eq(describeCard({ brand: "VISA", last4: "4242", authCode: "01234A" }), "VISA ••••4242, approval 01234A", "full description");
eq(describeCard({ brand: null, last4: "4242", authCode: null }), "Card ••••4242", "no brand or code");
eq(describeCard({ brand: "VISA", last4: null, authCode: null }), "", "nothing useful recorded");

console.log(`card-payment: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
