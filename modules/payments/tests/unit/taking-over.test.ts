import { expect, it } from "vitest";

import { opensOf, type Opens } from "../../src/rules/opens.ts";
import { decide, type NewPlan, type RunningPlan } from "../../src/rules/taking-over.ts";
import { moment, newPlan, now, running } from "./made-plans.ts";

/** What a buyer would say happened. */
function told(plan: NewPlan, olds: readonly RunningPlan[], owns: Opens = {}) {
  const decision = decide(plan, olds, { ...moment, owns });
  if (decision.kind === "same") return "nothing to pay";
  if (decision.kind === "owned")
    return decision.stops.length
      ? `owns it, asks to stop ${decision.stops.join("+")}`
      : "nothing to pay";
  const names = decision.stops.map(({ id }) => id).join("+") || "none";
  const when = decision.starts > now ? "later" : "now";
  if (decision.asksToStop) return `asks to stop ${names}, charged ${when}`;
  const asked = decision.beside.length ? `asks about ${decision.beside.join("+")}, ` : "";
  return `${asked}${names} stops, charged ${when}`;
}

const all = { videos: "all" };
const gold = { ...all, workshops: "all" };

it.each<[string, NewPlan, readonly RunningPlan[], string, Opens?]>([
  ["Join twice", newPlan({ opens: all }), [running("club", { opens: all })], "nothing to pay"],
  [
    "Month to year",
    newPlan({ opens: all, every: "year", amount: 6000 }),
    [running("club", { opens: all })],
    "club stops, charged now",
  ],
  [
    "Join again after cancelling",
    newPlan({ opens: all }),
    [running("club", { opens: all, renews: false })],
    "club stops, charged later",
  ],
  [
    "Join again after a failed card",
    newPlan({ opens: all }),
    [running("club", { opens: all, failed: true, left: 0 })],
    "club stops, charged now",
  ],
  [
    "Silver to Gold",
    newPlan({ opens: gold, amount: 4000 }),
    [running("silver", { opens: all })],
    "silver stops, charged now",
  ],
  [
    "Gold to Silver",
    newPlan({ opens: all }),
    [running("gold", { opens: gold, amount: 4000 })],
    "gold stops, charged later",
  ],
  [
    "Jazz beside Classical",
    newPlan({ opens: { jazz: "all" } }),
    [running("classical", { opens: { classical: "all" } })],
    "none stops, charged now",
  ],
  [
    "A lesson for a second child",
    newPlan({ creates: true, opens: all }),
    [running("anya", { record: "anya", opens: all })],
    "none stops, charged now",
  ],
  [
    "Only recordings, beside a lesson",
    newPlan({ opens: all, amount: 500 }),
    [running("anya", { record: "anya", opens: all })],
    "none stops, charged now",
  ],
  [
    "A lesson with the recordings they already pay for",
    newPlan({ creates: true, opens: all }),
    [running("recordings", { opens: all })],
    "recordings stops, charged now",
  ],
  [
    "Rack with guides to rack only",
    newPlan({ record: "rack5" }),
    [running("rack", { record: "rack5", opens: all })],
    "rack stops, charged later",
  ],
  [
    "Rack only to rack with guides",
    newPlan({ record: "rack5", opens: all }),
    [running("rack", { record: "rack5" })],
    "rack stops, charged now",
  ],
  ["A second gift of the same amount", newPlan({}), [running("gift")], "none stops, charged now"],
  [
    "Joining the club beside a gift",
    newPlan({ opens: all }),
    [running("gift")],
    "none stops, charged now",
  ],
  [
    "Two single courses to all of them",
    newPlan({ opens: { courses: "all" }, amount: 9000 }),
    [running("a", { opens: { courses: "a" } }), running("b", { opens: { courses: "b" } })],
    "a+b stops, charged now",
  ],
  [
    "Guide owned for good, then the guide as a plan",
    newPlan({ opens: { species: "all" } }),
    [running("coast", { opens: { species: "all", coast: "all" }, amount: 6000 })],
    "owns it, asks to stop coast",
    opensOf({ species: "all" }),
  ],
  [
    "Owned for good, no plan",
    newPlan({ opens: { species: "all" } }),
    [],
    "nothing to pay",
    opensOf({ species: "all" }),
  ],
  [
    "Coast and Fens to the guide alone",
    newPlan({ opens: { species: "all" } }),
    [
      running("coast", { opens: { species: "all", coast: "all" } }),
      running("fens", { opens: { species: "all", fens: "all" } }),
    ],
    "asks to stop coast+fens, charged later",
  ],
  [
    "The same plan, owned for good",
    newPlan({ opens: all }),
    [running("club", { opens: all })],
    "owns it, asks to stop club",
    opensOf(all),
  ],
  [
    "The same regions in another order",
    newPlan({ opens: { charts: ["west", "east"] } }),
    [running("both", { opens: { charts: ["east", "west"] } })],
    "nothing to pay",
  ],
  [
    "Two regions to one of them",
    newPlan({ opens: { charts: ["east"] } }),
    [running("both", { opens: { charts: ["east", "west"] }, amount: 2000 })],
    "both stops, charged later",
  ],
  [
    "One region to two",
    newPlan({ opens: { charts: ["west", "east"] }, amount: 2000 }),
    [running("east", { opens: { charts: "east" } })],
    "east stops, charged now",
  ],
  [
    "A new tenant at the same rent",
    newPlan({ record: "plot4", payer: "ben" }),
    [running("ann", { record: "plot4" })],
    "ann stops, charged later",
  ],
  [
    "A new tenant who also gets the guides",
    newPlan({ record: "plot4", opens: all, payer: "ben" }),
    [running("ann", { record: "plot4" })],
    "ann stops, charged later",
  ],
  [
    "Gold by the month to Silver by the year",
    newPlan({ opens: all, every: "year" }),
    [running("gold", { opens: gold, amount: 4000 })],
    "gold stops, charged later",
  ],
  [
    "Half a plot to a whole one, dearer",
    newPlan({ record: "plot4", amount: 2000 }),
    [running("half", { record: "plot4" })],
    "half stops, charged later",
  ],
  [
    "The same club at a new price",
    newPlan({ opens: all, amount: 1200 }),
    [running("club", { opens: all })],
    "club stops, charged later",
  ],
  [
    "A big plan and a single course to the middle one",
    newPlan({ opens: all }),
    [running("gold", { opens: gold }), running("one", { opens: { videos: "v1" } })],
    "gold+one stops, charged later",
  ],
  [
    "Full livery instead of grass, same horse",
    newPlan({ record: "misty", amount: 60_000 }),
    [running("grass", { record: "misty", amount: 30_000 })],
    "grass stops, charged later",
  ],
  [
    "Basic to Unlimited, each opening only itself",
    newPlan({ opens: { plans: "unlimited" } }),
    [running("basic", { opens: { plans: "basic" } })],
    "asks about basic, none stops, charged now",
  ],
  [
    "Basic to Unlimited, which opens both",
    newPlan({ opens: { plans: ["basic", "unlimited"] } }),
    [running("basic", { opens: { plans: "basic" } })],
    "basic stops, charged now",
  ],
  [
    "Silver in rupees to Gold in pounds",
    newPlan({ opens: gold, currency: "GBP" }),
    [running("silver", { opens: all, currency: "INR" })],
    "silver stops, charged later",
  ],
  [
    "Silver to Gold while a bank debit is on its way",
    newPlan({ opens: gold }),
    [running("silver", { opens: all, onItsWay: true })],
    "silver stops, charged later",
  ],
  [
    "An address that belongs to somebody's account",
    { ...newPlan({ record: "plot4" }), buyer: { accountId: null, email: "ann@home.example" } },
    [running("ann", { record: "plot4" })],
    "ann stops, charged later",
  ],
])("%s", (_, plan, olds, happens, owns) => {
  expect(told(plan, olds, owns)).toBe(happens);
});

it("goes back to Gold without a second payment while Silver still waits", () => {
  const paid = running("gold", { opens: gold, amount: 4000 }).paid;
  const silver = { ...running("silver", { opens: all }), paid };
  expect(decide(newPlan({ opens: gold, amount: 4000 }), [silver], moment)).toMatchObject({
    starts: paid.until,
    due: 4000,
    credit: 0,
    stops: [{ id: "silver", at: paid.until, credit: 0 }],
  });
});

it("never credits time that somebody else paid for, also when their plan was handed over", () => {
  const { paid } = running("ann", { record: "plot4" });
  const ben = { ...running("ben", { record: "plot4", payer: "ben" }), paid };
  const bigger = newPlan({ record: "plot4", opens: all, amount: 5000, payer: "ben" });
  expect(decide(bigger, [ben], moment)).toMatchObject({
    starts: paid.until,
    due: 5000,
    credit: 0,
  });
});
