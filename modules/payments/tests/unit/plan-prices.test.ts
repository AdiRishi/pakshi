import { expect, it } from "vitest";

import {
  decide,
  type Beginning,
  type Decision,
  type NewPlan,
  type RunningPlan,
} from "../../src/rules/taking-over.ts";
import { ann, day, moment, newPlan, now, running } from "./made-plans.ts";

const silver = { videos: "all" };
const gold = { videos: "all", workshops: "all" };

function begin(plan: NewPlan, olds: readonly RunningPlan[], at = moment): Beginning {
  const decision = decide(plan, olds, at);
  if (decision.kind !== "begins") throw new Error(`Nothing begins: ${decision.kind}`);
  return decision;
}
const paid = (from: string, until: string, worth: number): RunningPlan["paid"] => ({
  opens: { videos: ["all"] },
  every: "year",
  calendar: { from: Date.parse(from), periods: 1 },
  from: Date.parse(from),
  until: Date.parse(until),
  worth,
  onItsWay: false,
  buyer: ann,
  currency: "GBP",
});

it("charges the difference for the rest of the year and keeps the date", () => {
  // 73 of 365 days are over, so a fifth. Silver is £60 a year and Gold £150: 120 less 48.
  const old = {
    ...running("silver", { opens: silver, every: "year", amount: 6000 }),
    paid: paid("2026-12-28T09:00Z", "2027-12-28T09:00Z", 6000),
  };
  expect(begin(newPlan({ opens: gold, every: "year", amount: 15_000 }), [old])).toMatchObject({
    due: 7200,
    credit: 4800,
    until: old.paid.until,
    calendar: old.paid.calendar,
  });
});

it("keeps the last penny when 215 days remain on a large annual upgrade", () => {
  const old = {
    ...running("silver", { opens: silver, every: "year", amount: 1 }),
    paid: paid("2026-10-12T09:00Z", "2027-10-12T09:00Z", 0),
  };
  const plan = newPlan({ opens: gold, every: "year", amount: 999_899_834 });
  expect(begin(plan, [old]).due).toBe(588_982_094);
});

it("starts a new year today when a month becomes a year", () => {
  const old = running("club", { opens: silver, amount: 900 });
  expect(begin(newPlan({ opens: silver, every: "year", amount: 6000 }), [old])).toMatchObject({
    // 20 of 30 days are left.
    due: 5400,
    credit: 600,
    until: Date.parse("2028-03-11T09:00Z"),
    calendar: { from: now, periods: 1 },
  });
});

it("turns more unused time than the new price into days of the new plan", () => {
  const old = {
    ...running("silver", { opens: silver, every: "year", amount: 36_500 }),
    paid: paid("2026-12-28T09:00Z", "2027-12-28T09:00Z", 36_500),
  };
  const begins = begin(newPlan({ opens: gold, amount: 3100 }), [old]);
  // £292 is 9.419 times £31, and the month from 11 March has 31 days less the hour of summer time.
  expect(begins).toMatchObject({ due: 0, credit: 29_200 });
  expect((begins.until - now) / day).toBeCloseTo(291.608, 2);
  expect(begins.calendar).toEqual({ from: begins.until, periods: 0 });
});

it("keeps the last millisecond that an unused amount pays for", () => {
  const old = {
    ...running("silver", { opens: silver, every: "year", amount: 113 }),
    paid: paid("2027-03-11T09:00Z", "2028-03-11T09:00Z", 113),
  };
  const begins = begin(newPlan({ opens: gold, amount: 100 }), [old], {
    ...moment,
    timeZone: "UTC",
  });
  // 113 hundredths of 31 days.
  expect(begins).toMatchObject({ due: 0, credit: 113 });
  expect(begins.until - now).toBe(3_026_592_000);
});

it("gives no credit for time that was refunded", () => {
  const refunded = running("silver", { opens: silver });
  const nothing = { ...refunded, paid: { ...refunded.paid, worth: 0 } };
  expect(begin(newPlan({ opens: gold, every: "year", amount: 6000 }), [nothing]).due).toBe(6000);
});

it("waives the remaining 24 pence below the bank minimum", () => {
  const old = running("silver", { opens: silver });
  const year = newPlan({ opens: silver, every: "year", amount: 690 });
  expect(begin(year, [old])).toMatchObject({ due: 0, credit: 666 });
});

it("charges a sale with a new record in full while the old plan has a debit in flight", () => {
  const old = running("recordings", { opens: silver, onItsWay: true });
  expect(begin(newPlan({ creates: true, opens: silver }), [old])).toMatchObject({
    starts: now,
    waits: false,
    due: 1000,
    credit: 0,
    stops: [{ id: "recordings", at: old.paid.until, credit: 0 }],
  });
});

it("takes the rest of a small plan off the first charge when a bigger one runs out first", () => {
  const big = running("gold", { opens: gold, left: 5 });
  const small = running("one", { opens: { videos: "v1" }, amount: 600, left: 20 });
  expect(
    begin(newPlan({ opens: silver, every: "year", amount: 6000 }), [big, small]),
  ).toMatchObject({
    starts: big.paid.until,
    // 15 of the 30 days of the small one are left by then.
    due: 5700,
    credit: 300,
    stops: [
      { id: "gold", at: big.paid.until, credit: 0 },
      { id: "one", at: big.paid.until, credit: 300 },
    ],
  });
});

/** The same numbers in every run. */
function numbers(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

interface Member {
  have: RunningPlan | null;
  /** What they agreed to for afterwards. */
  agreed: { readonly plan: NewPlan; readonly begins: Beginning } | null;
}
const worthBetween = ({ paid: { worth, from, until } }: RunningPlan, one: number, other: number) =>
  (worth * (other - one)) / (until - from);

it("is fair in 20,000 random series of changes: everybody pays for the days that they had", () => {
  const random = numbers(7);
  const prices = { silver: { month: 600, year: 6000 }, gold: { month: 1500, year: 15_000 } };
  const names = ["silver", "gold"] as const;
  const lengths = ["month", "year"] as const;
  const opens = { silver: { videos: ["all"] }, gold: { videos: ["all"], workshops: ["all"] } };

  let unbalanced = null;
  for (let series = 0; series < 20_000; series += 1) {
    const zone = { ...moment, now };
    let clock = now;
    let paidIn = 0;
    let used = 0;
    let changes = 0;
    const history: { at: number; name: string; every: string; decision: Decision }[] = [];
    const member: Member = { have: null, agreed: null };

    const begins = (plan: NewPlan, { calendar, starts, until, due, credit }: Beginning) => {
      paidIn += due;
      member.have = {
        ...plan,
        id: "plan",
        renewsAs: "plan",
        renews: true,
        lastPaymentFailed: false,
        paid: {
          opens: plan.opens,
          every: plan.every,
          calendar,
          from: starts,
          until,
          worth: due + credit,
          onItsWay: false,
          buyer: ann,
          currency: "GBP",
        },
      };
      member.agreed = null;
    };
    const use = (until: number) => {
      used += member.have ? worthBetween(member.have, clock, until) : 0;
      clock = until;
    };
    /** Lets time pass, and renews what runs out on the way. */
    const pass = (until: number) => {
      while (member.have && member.have.paid.until <= until) {
        const { agreed, have } = member;
        const end = have.paid.until;
        use(end);
        const plan = agreed?.plan ?? { ...have, creates: false, first: null };
        begins(plan, agreed?.begins ?? begin(plan, [], { ...zone, now: end }));
      }
      use(until);
    };

    for (let step = 0; step < 9; step += 1) {
      const name = names[Math.floor(random() * 2)] ?? "silver";
      const every = lengths[Math.floor(random() * 2)] ?? "month";
      const plan: NewPlan = {
        opens: opens[name],
        record: null,
        times: null,
        once: null,
        creates: false,
        amount: prices[name][every],
        first: null,
        currency: "GBP",
        every,
        buyer: ann,
      };
      const { have: old, agreed } = member;
      const seen = old && agreed ? { ...old, ...agreed.plan } : old;
      const decision = decide(plan, seen ? [seen] : [], { ...zone, now: clock });
      history.push({ at: clock, name, every, decision });
      if (
        step === 0 &&
        (decision.kind !== "begins" || decision.due !== plan.amount || decision.credit !== 0)
      )
        throw new Error(`Wrong first price in series ${series}: ${JSON.stringify(history)}`);
      if (decision.kind === "begins") {
        changes += 1;
        if (decision.waits) member.agreed = { plan, begins: decision };
        else {
          const month = old?.paid.every === "month" && every === "year";
          if (decision.due > 0 && old?.paid.opens && name === "silver" && !month)
            throw new Error(`Charged twice in series ${series}: ${JSON.stringify(history)}`);
          begins(plan, decision);
        }
      }
      pass(clock + Math.floor(random() * 40 * day));
    }
    const ahead = member.have ? worthBetween(member.have, clock, member.have.paid.until) : 0;
    // Each change can round a penny down.
    if (!(Math.abs(paidIn - used - ahead) < changes + 1)) {
      unbalanced = { series, paidIn, used, ahead, changes, history };
      break;
    }
  }
  expect(unbalanced).toBeNull();
}, 30_000);
