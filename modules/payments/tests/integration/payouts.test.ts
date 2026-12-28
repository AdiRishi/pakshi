import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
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
