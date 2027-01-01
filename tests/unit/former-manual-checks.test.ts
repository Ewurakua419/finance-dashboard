/** Windows checks 94 and 102, which used to be done by hand. SYNTHETIC records. */
import { expect, it } from "vitest";
import { addJob } from "../../src/lib/tax";
import { forgetSeries } from "../../src/lib/cashflow";
import { setAllocation } from "../../src/lib/planning";
import { must, T0 } from "../support/ledger";
import { jobInput } from "../support/pay";
import { scenarioHousehold } from "../synthetic/scenarios";
import { withPerson } from "../support/retirement";

it("94: money set aside can't be promised to two goals", async () => {
  const { doc } = await scenarioHousehold();
  const earmark = must(doc.earmarks[0]);
  const goal = must(doc.goals[0]);
  const left = earmark.amount - doc.allocations.filter((a) => a.earmarkId === earmark.id && a.goalId !== goal.id).reduce((n, a) => n + a.amount, 0);
  expect(() => setAllocation(doc, earmark.id, goal.id, left + 1, T0)).toThrow("isn't allocated to another goal");
  expect(() => setAllocation(doc, earmark.id, goal.id, left, T0)).not.toThrow();
});

it("102: a regular payment that something uses can't be forgotten, and the reason names it", async () => {
  const h = await scenarioHousehold();
  const a = withPerson(h.doc, "SYNTHETIC Ada", "1980-05");
  const { doc } = addJob(a.doc, jobInput(a.id, { name: "SYNTHETIC main job", seriesId: h.salary.id }), T0);
  expect(() => forgetSeries(doc, h.salary.id, T0)).toThrow('It is the pay for "SYNTHETIC main job"');
});
