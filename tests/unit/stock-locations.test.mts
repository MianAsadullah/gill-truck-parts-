/**
 * Stock by location. The invariant under test: the per-location figures
 * always sum to quantityOnHand, before and after any transfer.
 */
import {
  locationBreakdown, quantityAt, transferRefusals, levelsAfterTransfer, type LevelRow,
} from "../../src/lib/stock-locations";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

const locs = [
  { id: "B", name: "Yard", isDefault: false },
  { id: "M", name: "Main", isDefault: true },
  { id: "C", name: "Annex", isDefault: false },
];
const sum = (rows: { quantity: number }[]) => Math.round(rows.reduce((a, r) => a + r.quantity, 0) * 10000) / 10000;

/* breakdown */
{
  const b = locationBreakdown(10, [], locs);
  eq(b.map((x) => [x.locationId, x.quantity]), [["M", 10], ["B", 0], ["C", 0]], "no levels: everything at the default, default listed first");
}
{
  const b = locationBreakdown(10, [{ locationId: "B", quantity: 3 }, { locationId: "C", quantity: 2.5 }], locs);
  eq(quantityAt(b, "M"), 4.5, "default is the remainder");
  eq(sum(b), 10, "breakdown sums to on-hand");
}
{
  const b = locationBreakdown(2, [{ locationId: "B", quantity: 5 }], locs);
  eq(quantityAt(b, "M"), -3, "counter sold stock that sits elsewhere: default shows the shortfall");
  eq(sum(b), 2, "still sums to on-hand");
}
eq(quantityAt(locationBreakdown(10, [{ locationId: "M", quantity: 99 }], locs), "M"), 10, "a stray default-location row is ignored");
eq(quantityAt(locationBreakdown(0.3, [{ locationId: "B", quantity: 0.1 }, { locationId: "C", quantity: 0.2 }], locs), "M"), 0, "0.1 + 0.2 does not leave float dust at the default");
{
  let threw = false;
  try { locationBreakdown(1, [], [{ id: "B", name: "Yard", isDefault: false }]); } catch { threw = true; }
  eq(threw, true, "no default location is an error");
}
eq(quantityAt(locationBreakdown(1, [], locs), "ZZ"), 0, "unknown location has nothing");

/* refusals */
const ok = { fromId: "M", toId: "B", quantity: 2, availableAtFrom: 5, fromActive: true, toActive: true, isStockItem: true };
eq(transferRefusals(ok), [], "clean transfer");
eq(transferRefusals({ ...ok, quantity: 5 }), [], "moving everything is allowed");
eq(transferRefusals({ ...ok, quantity: 5.0001 }).length, 1, "cannot move more than is there");
eq(transferRefusals({ ...ok, toId: "M" }), ["Choose two different locations."], "same location");
eq(transferRefusals({ ...ok, quantity: 0 }), ["Enter a quantity greater than zero."], "zero");
eq(transferRefusals({ ...ok, quantity: -1 }), ["Enter a quantity greater than zero."], "negative");
eq(transferRefusals({ ...ok, quantity: Number.NaN }), ["Enter a quantity greater than zero."], "NaN");
eq(transferRefusals({ ...ok, availableAtFrom: -3, quantity: 1 })[0].startsWith("Only 0 available"), true, "a shortfall location reports 0 available, not a negative");
eq(transferRefusals({ ...ok, fromActive: false, toActive: false }).length, 2, "inactive locations");
eq(transferRefusals({ ...ok, isStockItem: false })[0], "Only stocked parts can be transferred.", "service items");

/* levels after transfer */
const levels: LevelRow[] = [{ locationId: "B", quantity: 3 }];
eq(levelsAfterTransfer(levels, "M", "M", "B", 2), [{ locationId: "B", quantity: 5 }], "default -> other: only the other row changes");
eq(levelsAfterTransfer(levels, "M", "B", "M", 3), [{ locationId: "B", quantity: 0 }], "other -> default: row drops to zero for deletion");
eq(levelsAfterTransfer(levels, "M", "B", "C", 1), [{ locationId: "B", quantity: 2 }, { locationId: "C", quantity: 1 }], "other -> other: both rows");
{
  let threw = false;
  try { levelsAfterTransfer(levels, "M", "B", "C", 4); } catch { threw = true; }
  eq(threw, true, "cannot take a stored level below zero");
}
/* invariant: on-hand unchanged by any sequence of transfers */
{
  let lv: LevelRow[] = [{ locationId: "B", quantity: 4 }, { locationId: "C", quantity: 1 }];
  const moves: [string, string, number][] = [["M", "C", 2.5], ["B", "M", 1], ["C", "B", 3.5], ["B", "C", 0.25]];
  let okAll = true;
  for (const [f, t, q] of moves) {
    const changed = levelsAfterTransfer(lv, "M", f, t, q);
    const map = new Map(lv.map((l) => [l.locationId, l.quantity]));
    for (const c of changed) map.set(c.locationId, c.quantity);
    lv = [...map].map(([locationId, quantity]) => ({ locationId, quantity }));
    if (sum(locationBreakdown(20, lv, locs)) !== 20) okAll = false;
  }
  eq(okAll, true, "total is 20 after every transfer in a sequence");
  eq(locationBreakdown(20, lv, locs).map((x) => x.quantity), [13.5, 6.25, 0.25], "final positions");
}

console.log(`stock-locations: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
