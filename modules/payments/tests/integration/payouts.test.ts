import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import type { PaymentProvider, Settled, TakenBack } from "../../src/provider/index.ts";
import { browserOf, notify } from "../people.ts";
import { day, money, openSite, type TestSite } from "../site.ts";

const midnight = (on: string) => Date.parse(`${on}T00:00:00Z`);
const march = { steps: [midnight("2027-03-01")], until: midnight("2027-03-28") };

/** A course that Asha pays on 10 March, and that the bank pays out at midnight. */
async function paidOut() {
  const site = await openSite();
  const course = await browserOf(site, "asha").buy({ title: "Pottery course", amount: 12_000 });
  await site.advance(day);
  const [payout] = (await sums(site))?.latest ?? [];
  if (!payout) throw new Error("Nothing was paid out");
  return { site, course, payout };
}
const sums = async (site: TestSite) => {
  const [pounds] = await site.staff("money.payouts", march);
  return pounds;
};
const file = async (site: TestSite, from: string, until: string) => {
  const time = { from: midnight(from), until: midnight(until) };
  const { csv } = await site.staff("money.export", { ...time, by: "payout" });
  return csv.trim().split("\r\n").slice(1);
};

it("links a payment to its payout, and a payout to its payments", async () => {
  const { site, course, payout } = await paidOut();
  expect(payout).toMatchObject({
    reference: "PAYOUT 2027-03-11",
    state: "reported",
    received: money(11_880),
    fees: money(120),
  });
  expect(await site.staff("money.payout", { id: payout.id })).toMatchObject({
    count: 1,
    items: [
      {
        kind: "payment",
        title: "Pottery course",
        payment: course,
        amount: money(12_000),
        fee: money(120),
      },
    ],
  });
  expect(await site.staff("money.payment", { id: course })).toMatchObject({
    settled: [{ kind: "payment", amount: money(12_000), fee: money(120), payout: payout.id }],
  });
});

it("takes a payout off again once the bank sends it back, on the day of that", async () => {
  const { site, course, payout } = await paidOut();
  await site.staff("money.check_payout", { payout: payout.id, found: true });
  expect(await sums(site)).toMatchObject({ received: money(11_880), unchecked: 0 });
  const before = await file(site, "2027-03-11", "2027-03-12");

  await site.advance(5 * day);
  await site.bank.feel({ failedPayouts: [payout.reference] });
  await site.advance(day);
  await site.advance(day);

  expect(await sums(site)).toMatchObject({
    received: money(0),
    missing: money(11_880),
    latest: [{ id: payout.id, state: "failed", at: payout.at, failedAt: expect.any(Number) }],
  });
  const alerts = await site.staff("money.alerts", {});
  expect(alerts).toMatchObject([{ payout: payout.id }]);
  expect(alerts[0]?.words).toContain("£118.80");
  expect(alerts[0]?.words).toContain("Mira had found it on the bank statement");
  // The buyer has paid all the same, and keeps the course.
  expect(await site.staff("money.payment", { id: course })).toMatchObject({
    standing: "paid",
    settled: [{ state: "failed" }],
  });
  // The file of the first day is as it was, and the money comes off on the day when it went back.
  expect(await file(site, "2027-03-11", "2027-03-12")).toEqual(before);
  expect(await file(site, "2027-03-12", "2027-03-20")).toEqual([
    "2027-03-17,payout sent back,,,The bank sent this payout back,,,pretend,,,,-118.80,GBP,PAYOUT 2027-03-11,2027-03-11",
  ]);
  await expect(
    site.staff("money.check_payout", { payout: payout.id, found: true }),
  ).rejects.toMatchObject({ code: "condition" });
});

it("asks about a payout that isn't on the bank statement until somebody finds it", async () => {
  const { site, payout } = await paidOut();
  await site.staff("money.check_payout", { payout: payout.id, found: false });
  expect(await sums(site)).toMatchObject({ received: money(0), missing: money(11_880) });
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payout: payout.id, words: expect.stringContaining("PAYOUT 2027-03-11") },
  ]);
  await site.staff("money.check_payout", { payout: payout.id, found: true });
  expect(await sums(site)).toMatchObject({ received: money(11_880), missing: money(0) });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await site.staff("money.payout", { id: payout.id })).toMatchObject({
    state: "arrived",
    checkedBy: "Mira",
  });
});

it("tells staff once of a first payout that never reached the bank account", async () => {
  const site = await openSite();
  await site.bank.feel({ failedPayouts: ["PAYOUT 2027-03-11"] });
  const course = await browserOf(site, "asha").buy({ title: "Pottery course", amount: 12_000 });
  await site.advance(day);
  await site.advance(day);
  await site.advance(day);
  const [alert, ...others] = await site.staff("money.alerts", {});
  expect(others).toEqual([]);
  // Nothing was ever paid out, so there is no page and no line that could be taken off.
  expect(alert).toMatchObject({
    payout: null,
    isLostPayout: true,
    title: "pretend PAYOUT 2027-03-11",
  });
  expect(alert?.words).toContain("couldn't pay £118.80 into your bank account");
  expect(alert?.words).toContain("This account is closed.");
  expect(await sums(site)).toBeUndefined();
  expect(await file(site, "2027-03-10", "2027-03-20")).toEqual([]);
  expect(await site.staff("money.payment", { id: course })).toMatchObject({
    standing: "paid",
    settled: [],
  });
  // It stays off the list once staff have dealt with it, although the provider still lists it.
  await site.staff("money.solved", { about: alert?.about ?? "" });
  await site.advance(day);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("doesn't tell of a payout that failed before anybody paid here", async () => {
  const failed = {
    id: "po_old",
    amount: { minorUnits: 900, currency: "GBP" },
    paidOutAt: "2027-02-20",
    at: null,
    said: null,
  };
  const until = new Date("2027-03-20T00:00:00Z");
  const site = await openSite({
    bankIs: { payouts: () => Effect.succeed({ settled: [], failed: [failed], until }) },
  });
  await browserOf(site, "asha").buy({ title: "Pottery course", amount: 12_000 });
  await site.advance(day);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

const pounds = (minorUnits: number) => ({ minorUnits, currency: "GBP" });

function statement(until: Date, settled: readonly Settled[], back: readonly TakenBack[] = []) {
  return (bank: PaymentProvider): Partial<PaymentProvider> => ({
    look: (checkout) =>
      Effect.map(bank.look(checkout), (found) =>
        found?.state === "paid" ? { ...found, reference: "pay_1" } : found,
      ),
    history: () => Effect.succeed({ paid: [], takenBack: back.length ? ["pay_1"] : [] }),
    takenBack: () => Effect.succeed(back),
    payouts: () => Effect.succeed({ settled, failed: [], until }),
  });
}

it.each([
  { change: "account", price: 2000, sale: "20.00", currency: "GBP", provider: "pretend" },
  { change: "provider", price: 120000, sale: "1200.00", currency: "MUR", provider: "by_link" },
])(
  "keeps reused references separate after a change of $change",
  async ({ change, price, sale, currency, provider }) => {
    const at = new Date("2027-03-11");
    const old = { payment: "pay_1", payout: { id: "batch", at }, fee: 0, title: null };
    const next = { ...old, payout: { id: "batch", at: new Date("2027-03-13") } };
    const earlier = statement(
      at,
      [{ ...old, id: "1", kind: "back", refund: "case", amount: pounds(-200) }],
      [
        { id: "case", why: "dispute", amount: pounds(200), at, decided: null },
        { id: "ret", why: "refund", amount: pounds(300), at, decided: null },
      ],
    );
    const later = statement(next.payout.at, [
      { ...next, id: "1", kind: "payment", refund: null, amount: pounds(2000), fee: 50 },
      { ...next, id: "2", kind: "back", refund: "unknown", amount: pounds(-300) },
    ]);
    let pretend = earlier;
    const site = await openSite({
      bankIs: (bank) => (bank.renewals.kind === "by_link" ? later(bank) : pretend(bank)),
    });
    const first = await browserOf(site, "asha").buy({ title: "Trip" });
    await site.advance(day);
    if (change === "account") {
      site.useAccount("second");
      pretend = later;
    }
    const second = await browserOf(site, "ben").buy({ title: "Course", amount: price, currency });
    await site.advance(2 * day);

    const previous = await site.staff("money.payment", { id: first });
    const current = await site.staff("money.payment", { id: second });
    expect(previous.settled).toMatchObject([{ kind: "back", amount: money(-200) }]);
    expect(current.settled).toMatchObject([
      { kind: "payment", amount: money(2000) },
      { kind: "back", amount: money(-300) },
    ]);
    expect(
      await site.staff("money.payout", { id: current.settled[0]?.payout ?? "" }),
    ).toMatchObject({
      received: money(1650),
      items: [{ payment: second }, { payment: second }],
    });

    const paid = `2027-03-11,payment,${sale},${currency},Course,,ben@home.example,${provider},pay_1,${second},0.50,19.50,GBP,batch,2027-03-13`;
    const disputed = `2027-03-11,dispute,-2.00,GBP,Trip,,asha@home.example,pretend,pay_1,${first},0.00,-2.00,GBP,batch,2027-03-11`;
    const unknown = `2027-03-13,other,-3.00,GBP,Not in the books: unknown,,,${provider},pay_1,,0.00,-3.00,GBP,batch,2027-03-13`;
    const sales = await site.staff("money.export", { from: 0, until: march.until, by: "sale" });
    const saleRows = sales.csv.trim().split("\r\n").slice(1);
    expect(saleRows.toSorted()).toEqual(
      [
        `2027-03-10,payment,10.00,GBP,Trip,,asha@home.example,pretend,pay_1,${first},,,,,`,
        `2027-03-11,refund,-3.00,GBP,Trip,,asha@home.example,pretend,pay_1,${first},,,,,`,
        disputed,
        paid,
        unknown,
      ].toSorted(),
    );
    expect(await file(site, "2027-03-11", "2027-03-14")).toEqual([
      disputed,
      "2027-03-11,payout,,,All of this payout,,,pretend,,,0.00,-2.00,GBP,batch,2027-03-11",
      paid,
      unknown,
      `2027-03-13,payout,,,All of this payout,,,${provider},,,0.50,16.50,GBP,batch,2027-03-13`,
    ]);
  },
);

it("reconciles the same dashboard refund and dispute references independently for each merchant", async () => {
  const returns = (at: Date, decided: TakenBack["decided"]) =>
    statement(
      at,
      [],
      [
        { id: "ret", why: "refund", amount: pounds(300), at, decided: null },
        { id: "case", why: "dispute", amount: pounds(200), at, decided },
      ],
    );
  let current = returns(new Date("2027-03-11"), null);
  const site = await openSite({ bankIs: (bank) => current(bank) });
  const first = await browserOf(site, "asha").buy({ title: "Trip" });
  await site.advance(day);
  site.useAccount("second");
  const next = new Date("2027-03-12");
  current = returns(next, null);
  const second = await browserOf(site, "ben").buy({ title: "Course" });
  await site.advance(day);

  const pending = {
    retained: money(500),
    refunds: expect.arrayContaining([
      expect.objectContaining({ reference: "ret", amount: money(300), state: "done" }),
      expect.objectContaining({ reference: "case", amount: money(200), state: "done" }),
    ]),
  };
  expect(await site.staff("money.payment", { id: second })).toMatchObject(pending);
  current = returns(next, "won");
  await site.advance(day);
  expect(await site.staff("money.payment", { id: second })).toMatchObject({
    retained: money(700),
    refunds: expect.arrayContaining([expect.objectContaining({ reference: "case", state: "won" })]),
    alerts: [{ wantsDecision: true, words: expect.stringContaining("£3.00") }],
  });
  expect(await site.staff("money.payment", { id: first })).toMatchObject({
    ...pending,
    alerts: [{ wantsDecision: true }, { wantsDecision: true }],
  });
});

it("applies a refund notice to the current merchant before the next comparison", async () => {
  const back: TakenBack[] = [];
  const report = statement(new Date("2027-03-10"), [], back);
  const site = await openSite({
    bankIs: (bank) => ({
      ...report(bank),
      readNotice: () => Effect.succeed({ reference: "pay_1" }),
    }),
  });
  const first = await browserOf(site, "asha").buy({ title: "Trip" });
  site.useAccount("second");
  const second = await browserOf(site, "ben").buy({ title: "Course" });
  back.push({
    id: "ret",
    why: "refund",
    amount: pounds(300),
    at: new Date(site.now()),
    decided: null,
  });

  expect(await notify(site, { id: "refund_event" })).toBe(200);
  await site.settleDown();
  expect(await site.staff("money.payment", { id: second })).toMatchObject({
    retained: money(700),
    refunds: [{ reference: "ret", amount: money(300) }],
  });
  expect(await site.staff("money.payment", { id: first })).toMatchObject({
    retained: money(1000),
    refunds: [],
  });
});
