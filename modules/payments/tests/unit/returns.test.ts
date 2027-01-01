import { expect, it } from "vitest";

import {
  planReturn,
  planTaken,
  recordsOf,
  type ArrivedPayment,
  type PaidSubscription,
  type ReturnFacts,
  type ReturnRequest,
} from "../../src/rules/returns.ts";
import type { RecordName } from "../../src/rules/taking-over.ts";

const stay: RecordName = { collection: "stays", id: "stay" };
const repair: RecordName = { collection: "repairs", id: "repair" };
const locker: RecordName = { collection: "lockers", id: "locker" };

let made = 0;
const payment = (
  id: string,
  amount: number,
  change: Partial<ArrivedPayment> = {},
): ArrivedPayment => ({
  id,
  paidAt: (made += 1),
  currency: "GBP",
  holdings: amount ? [{ source: id, amount }] : [],
  created: [],
  for: null,
  subscription: null,
  ...change,
});
const subscription = (change: Partial<PaidSubscription> = {}): PaidSubscription => ({
  id: "rent",
  record: locker,
  madeRecord: true,
  lastPayments: ["may"],
  ...change,
});

/** `refund(...)` as the site writes it, and what it says about each payment. */
function refund(
  target: string | RecordName,
  { amount = null, keep = amount !== null, ...options }: Partial<ReturnRequest>,
  { goes, ...given }: Partial<ReturnFacts>,
) {
  const facts = { payments: [], subscriptions: [], ...given };
  const records =
    target instanceof Object
      ? [target]
      : facts.payments
          .filter(({ id }) => id === target)
          .flatMap((one) => recordsOf(one, facts.subscriptions));
  const plan = planReturn(
    {
      target: target instanceof Object ? { record: target } : { payment: target },
      amount,
      keep,
      currency: null,
      anyway: false,
      ...options,
    },
    { ...facts, goes: goes ?? records },
  );
  if ("refused" in plan) return plan.refused;
  const { parts, removes, ...rest } = plan;
  return {
    ...rest,
    removes: removes.map(({ id }) => id),
    back: parts.map(({ payment: from, source, amount: part }) =>
      from === source ? `${part} of ${from}` : `${part} of ${from} to the card of ${source}`,
    ),
  };
}

const deposit = payment("deposit", 5000, { created: [stay] });
const rest = payment("rest", 15_000, { for: stay });
const mending = payment("mending", 900, { for: repair });
const bookings = { payments: [deposit, rest, mending] };

it("cancels a record with what goes with it, and gives back all that was paid for them", () => {
  expect(refund(stay, {}, { ...bookings, goes: [stay, repair] })).toEqual({
    back: ["900 of mending", "15000 of rest", "5000 of deposit"],
    removes: ["stay", "repair"],
    cancels: ["deposit", "rest", "mending"],
    closes: ["deposit"],
    ends: [],
  });
  expect(refund(stay, {}, {})).toMatchObject({ back: [], removes: ["stay"] });
});

it("gives back a part from the newest payment first, and cancels only when it is told to", () => {
  expect(refund(stay, { amount: 16_000, keep: false }, bookings)).toMatchObject({
    back: ["15000 of rest", "1000 of deposit"],
    removes: ["stay"],
  });
  expect(refund(stay, { amount: 0, keep: false }, bookings)).toMatchObject({
    back: [],
    removes: ["stay"],
  });
  expect(refund(stay, { amount: 2000, keep: true }, bookings)).toEqual({
    back: ["2000 of rest"],
    removes: [],
    cancels: [],
    closes: [],
    ends: [],
  });
});

it("refuses more than is left and another currency", () => {
  expect(refund(stay, { amount: 20_001, keep: true }, bookings)).toBe("too_much");
  expect(refund("rest", { amount: 15_001 }, bookings)).toBe("too_much");
  expect(refund("rest", { amount: 100, currency: "EUR" }, bookings)).toBe("currency");
});

it("cancels each record of a payment, or only gives back its money", () => {
  expect(refund("deposit", {}, bookings)).toEqual({
    back: ["15000 of rest", "5000 of deposit"],
    removes: ["stay"],
    cancels: ["deposit", "rest"],
    closes: ["deposit"],
    ends: [],
  });
  const money = { removes: [], cancels: [], closes: [], ends: [] };
  expect(refund("deposit", { keep: true }, bookings)).toEqual({
    back: ["5000 of deposit"],
    ...money,
  });
  expect(refund("deposit", { amount: 700 }, bookings)).toEqual({
    back: ["700 of deposit"],
    ...money,
  });
  expect(refund("rest", {}, bookings)).toMatchObject({ back: ["15000 of rest"], removes: [] });
});

it("asks for an amount when one of several records that were bought together goes", () => {
  const other = { collection: "stays", id: "other" };
  const both = payment("both", 8000, { created: [stay, other] });
  expect(refund(stay, {}, { payments: [both] })).toBe("bought_together");
  expect(refund(stay, { amount: 3000, keep: false }, { payments: [both] })).toMatchObject({
    back: ["3000 of both"],
    removes: ["stay"],
    closes: [],
  });
  const last = payment("both", 5000, { created: [other] });
  expect(refund(other, {}, { payments: [last] })).toMatchObject({ closes: ["both"] });
});

const april = payment("april", 1000, { subscription: "rent" });
const may = payment("may", 1000, { subscription: "rent" });
const lockers = { payments: [april, may], subscriptions: [subscription()] };

it("gives back only the last payment of the subscription that pays for a record", () => {
  const over = { back: ["1000 of may"], removes: ["locker"], ends: ["rent"] };
  expect(refund(locker, {}, lockers)).toMatchObject(over);
  expect(refund("may", {}, lockers)).toMatchObject(over);
  expect(refund(locker, { amount: 1001, keep: true }, lockers)).toBe("too_much");
  const former = payment("former", 700, { subscription: "taken-over" });
  expect(refund(locker, {}, { ...lockers, payments: [former, april, may] })).toMatchObject(over);
});

it("gives back an earlier month, and everything goes on", () => {
  expect(refund("april", {}, lockers)).toEqual({
    back: ["1000 of april"],
    removes: [],
    cancels: ["april"],
    closes: ["april"],
    ends: [],
  });
});

it("keeps a record that was there before the subscription", () => {
  const facts = { ...lockers, subscriptions: [subscription({ madeRecord: false })] };
  expect(refund("may", {}, facts)).toMatchObject({ removes: [], ends: ["rent"] });
});

it("refuses to give back a month if that would also give back a repair", () => {
  const paid = payment("lock", 400, { for: locker });
  const facts = { ...lockers, payments: [april, may, paid] };
  expect(refund("may", {}, facts)).toBe("takes_others");
  expect(refund("may", { keep: true }, facts)).toMatchObject({ back: ["1000 of may"], ends: [] });
  expect(refund(locker, {}, facts)).toMatchObject({ back: ["400 of lock", "1000 of may"] });
  expect(refund("may", { anyway: true }, facts)).toMatchObject({
    back: ["400 of lock", "1000 of may"],
    ends: ["rent"],
  });
  const returned = { ...facts, payments: [april, may, payment("lock", 0, { for: locker })] };
  expect(refund("may", {}, returned)).toMatchObject({ ends: ["rent"] });
});

it("gives credit back to the card that it came from", () => {
  const silver = payment("silver", 1000, { subscription: "old" });
  const gold = payment("gold", 0, {
    subscription: "new",
    holdings: [
      { source: "gold", amount: 7500 },
      { source: "silver", amount: 5000 },
    ],
  });
  const facts = {
    payments: [silver, gold],
    subscriptions: [subscription({ id: "new", record: null, lastPayments: ["gold"] })],
  };
  expect(refund("gold", {}, facts)).toMatchObject({
    back: ["7500 of gold", "5000 of gold to the card of silver"],
    ends: ["new"],
  });
  expect(refund("silver", {}, facts)).toMatchObject({ back: ["1000 of silver"], ends: [] });
});

it("ends both plans when the older one's payment goes back while the new one waits", () => {
  const facts = {
    payments: [payment("gold", 4000, { subscription: "old" })],
    subscriptions: [subscription({ id: "silver", record: null, lastPayments: ["gold"] })],
  };
  expect(refund("gold", {}, facts)).toMatchObject({ back: ["4000 of gold"], ends: ["silver"] });
});

it("takes money from the original payment before using credit transferred to another plan", () => {
  const holders = [
    { payment: "gold", amount: 400 },
    { payment: "silver", amount: 600 },
  ];
  expect(planTaken("silver", holders, 200)).toEqual([{ payment: "silver", amount: 200 }]);
  // What it gave to a later plan as credit went to the bank too.
  expect(planTaken("silver", holders, 1000)).toEqual([
    { payment: "silver", amount: 600 },
    { payment: "gold", amount: 400 },
  ]);
});
