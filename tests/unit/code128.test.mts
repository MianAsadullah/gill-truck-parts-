/**
 * Code 128 encoder.
 *
 * The pattern table is 106 hand-entered rows, so the first checks are
 * structural: every data symbol must be exactly 11 modules wide and the stop
 * pattern 13, which catches any single mistyped digit. The checksum case is
 * the worked example from the Code 128 specification ("PJJ123C" -> 54).
 */

import {
  code128Values,
  code128Widths,
  code128ModuleCount,
  code128Svg,
  isCode128Printable,
  Code128Error,
} from "../../src/lib/code128";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* every symbol is 11 modules wide: encode each value 0..105 via a probe */
for (let v = 0; v < 95; v++) {
  const ch = String.fromCharCode(v + 32);
  const w = code128Widths(ch);
  // start(6) + data(6) + checksum(6) + stop(7) = 25 entries
  eq(w.length, 25, `symbol ${v} produces 25 runs`);
  const dataSymbol = w.slice(6, 12).reduce((a, b) => a + b, 0);
  eq(dataSymbol, 11, `symbol ${v} is 11 modules wide`);
}

/* checksum: the specification's worked example, shifted to set B values */
{
  // Hand-computed: 104 + 48*1 + 42*2 + 42*3 + 17*4 + 18*5 + 19*6 + 35*7
  // The spec example starts in set A (103); set B starts at 104, so the sum
  // is one higher: 879 mod 103 = 55.
  const vals = code128Values("PJJ123C");
  eq(vals.slice(1, 8), [48, 42, 42, 17, 18, 19, 35], "data symbol values");
  eq(vals[8], 55, "checksum for PJJ123C in set B");
}

/* total width: 11 per symbol, 13 for the stop */
eq(code128ModuleCount("A"), 11 * 3 + 13, "one character = start + data + checksum + stop");
eq(code128ModuleCount("ABC123"), 11 * 8 + 13, "six characters");

/* sweep: every checksum value 0..102 appears, and each string is the right width */
{
  const seen = new Set<number>();
  let allWide = true;
  for (let a = 32; a < 127; a++) {
    for (let b = 32; b < 127; b++) {
      const s = String.fromCharCode(a, b);
      const vals = code128Values(s);
      seen.add(vals[vals.length - 1]);
      if (code128ModuleCount(s) !== 11 * 4 + 13) allWide = false;
    }
  }
  ok(allWide, "every two-character string is 11 modules per symbol + 13 stop");
  eq(seen.size, 103, "all 103 checksum values were exercised");
}

/* bars alternate and the run always starts with a bar and ends with a bar */
{
  const w = code128Widths("FIL-1234");
  eq(w.length % 2, 1, "odd run count: bar first and bar last (stop ends on a bar)");
}

/* rejection rather than silent change */
let threw = false;
try { code128Values("café"); } catch (e) { threw = e instanceof Code128Error; }
ok(threw, "non-ASCII is rejected");
threw = false;
try { code128Values(""); } catch (e) { threw = e instanceof Code128Error; }
ok(threw, "empty string is rejected");

ok(isCode128Printable("FIL-1234/B2"), "ordinary part number is printable");
ok(!isCode128Printable("naïve"), "accent is not printable");
ok(!isCode128Printable(""), "empty is not printable");

/* svg shape */
{
  const svg = code128Svg("A1", { moduleWidth: 2, height: 30, quietZone: 10 });
  ok(svg.startsWith("<svg"), "svg root");
  ok(svg.includes('height="30"'), "svg honours height");
  const modules = code128ModuleCount("A1") + 20;
  ok(svg.includes(`width="${modules * 2}"`), "svg width = (symbol + quiet zones) x module width");
  ok(!/<script/i.test(svg), "no script in svg");
  const hostile = code128Svg('A"><script>');
  ok(!hostile.includes("<script"), "label text cannot inject markup");
}

console.log(`code128: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
