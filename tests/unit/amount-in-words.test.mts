import { amountInWords, wholeNumberToWords } from "../../src/lib/amount-in-words";
let pass=0, fail=0;
const eq=(got:string,want:string,label:string)=>{ if(got===want){pass++;} else {fail++; console.log(`FAIL ${label}\n  got  ${got}\n  want ${want}`);} };
eq(amountInWords(4500), "Four Thousand Five Hundred and 00/100 Dollars", "mockup amount");
eq(amountInWords(0), "Zero and 00/100 Dollars", "zero");
eq(amountInWords(0.05), "Zero and 05/100 Dollars", "cents only");
eq(amountInWords(1), "One and 00/100 Dollars", "one");
eq(amountInWords(15), "Fifteen and 00/100 Dollars", "teen");
eq(amountInWords(20), "Twenty and 00/100 Dollars", "round ten");
eq(amountInWords(42.42), "Forty-Two and 42/100 Dollars", "hyphenated");
eq(amountInWords(100), "One Hundred and 00/100 Dollars", "hundred");
eq(amountInWords(101), "One Hundred One and 00/100 Dollars", "hundred one");
eq(amountInWords(1000), "One Thousand and 00/100 Dollars", "thousand");
eq(amountInWords(1000000), "One Million and 00/100 Dollars", "million");
eq(amountInWords(1000000.01), "One Million and 01/100 Dollars", "million + cent");
eq(amountInWords(1234567.89), "One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven and 89/100 Dollars", "big");
eq(amountInWords(1005), "One Thousand Five and 00/100 Dollars", "skipped hundreds group");
eq(amountInWords(1000005), "One Million Five and 00/100 Dollars", "skipped middle group");
eq(amountInWords(90), "Ninety and 00/100 Dollars", "ninety");
eq(amountInWords(919), "Nine Hundred Nineteen and 00/100 Dollars", "919");
// float safety
eq(amountInWords(0.1+0.2), "Zero and 30/100 Dollars", "float drift 0.1+0.2");
eq(amountInWords(10.005), "Ten and 01/100 Dollars", "half-cent rounds up");
eq(amountInWords(2.675), "Two and 68/100 Dollars", "classic float case");
// currency
eq(amountInWords(5, {currency:"GBP"}), "Five and 00/100 Pounds", "GBP");
eq(amountInWords(5, {currency:"XYZ"}), "Five and 00/100 XYZ", "unknown currency falls back");
eq(amountInWords(5.5, {fractionAsDigits:false}), "Five Dollars and Fifty Cents", "spelled cents");
eq(amountInWords(5, {fractionAsDigits:false}), "Five Dollars Exactly", "exact");
eq(wholeNumberToWords(0), "Zero", "whole zero");
// rejections
for (const [v,label] of [[-1,"negative"],[NaN,"NaN"],[Infinity,"Infinity"]] as [number,string][]) {
  try { amountInWords(v); fail++; console.log("FAIL "+label+" was accepted"); } catch { pass++; }
}
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail?1:0);
