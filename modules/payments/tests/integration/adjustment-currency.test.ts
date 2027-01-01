import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, money, openSite } from "../site.ts";

async function school() {
  let wrongPayment: string | null = null;
  const site = await openSite({
    bankIs: (bank) => ({
      takenBack: (payment) =>
        Effect.map(bank.takenBack(payment), (all) =>
          payment === wrongPayment
            ? all.map((item) => ({ ...item, amount: { ...item.amount, currency: "INR" } }))
            : all,
        ),
    }),
  });
  const report = async (mismatch: string | null) => {
    wrongPayment = mismatch;
    await site.hourly();
  };
  return { site, buyer: browserOf(site, "asha"), report };
}

it("keeps other refunds moving while one payment waits for a currency correction", async () => {
  const { site, buyer, report } = await school();
  const id = await buyer.buy({ amount: 1200, title: "Club", every: "month" });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  const ben = browserOf(site, "ben");
  const other = await ben.buy({ amount: 1000 });
  const { reference } = await site.staff("money.payment", { id: other });
  assert.isNotNull(reference);
  await site.bank.takeBack(paid.reference, "refund", 300);
  await site.bank.takeBack(reference, "refund", 400);

  await report(paid.reference);
  expect(await ben.payment(other)).toMatchObject({ refunded: money(400) });
  const [problem] = (await site.staff("money.payment", { id })).alerts;
  assert.isDefined(problem);
  expect(await buyer.payment(id)).toMatchObject({ status: "paid", refunded: null });
  expect((await site.staff("money.payment", { id })).left).toEqual(money(1200));
  const memberships = () =>
    site.staff("money.memberships", { search: "asha", show: "running", cursor: null });
  expect((await memberships()).items).toMatchObject([{ state: "active" }]);

  await site.advance(5 * day);
  await report(null);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).not.toContainEqual(problem);
  expect(await site.bank.refunds()).toHaveLength(2);
  expect((await memberships()).items).toMatchObject([{ state: "paused" }]);
  expect(await buyer.payment(id)).toMatchObject({ refunded: money(300) });
  expect((await site.staff("money.payment", { id })).left).toEqual(money(900));
});

it("keeps a dispute open until the bank confirms the win in the payment currency", async () => {
  const { site, buyer, report } = await school();
  const id = await buyer.buy({ amount: 1200 });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "dispute", 300);
  await site.hourly();
  const [dispute] = await site.bank.refunds();
  assert.isDefined(dispute);
  await site.bank.decide(dispute.id, "won");

  const [open] = await site.staff("money.alerts", {});
  assert.isDefined(open);
  await report(paid.reference);
  expect((await site.staff("money.payment", { id })).left).toEqual(money(900));
  expect(await site.staff("money.alerts", {})).toContainEqual(open);

  await report(null);
  expect((await site.staff("money.payment", { id })).left).toEqual(money(1200));
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("keeps the last verified refund visible when a restored sale has conflicting currencies", async () => {
  const { site, buyer, report } = await school();
  const restore = await site.backUp();
  await buyer.buy({ amount: 1200, title: "Course" });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "refund", 300);
  await restore();
  await report(paid.reference);

  const ben = browserOf(site, "ben");
  const other = await ben.buy({ amount: 1000 });
  expect(await ben.payment(other)).toMatchObject({ status: "paid" });
  const [missing] = await site.staff("money.alerts", {});
  assert.isDefined(missing);
  expect(missing.words).toContain("£12.00");
  expect(missing.words).toContain("currency");
  expect(missing.words).not.toContain("£3.00");

  await site.advance(3 * day);
  await report(null);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { at: missing.at, words: expect.stringContaining("£3.00") },
  ]);
  await site.bank.takeBack(paid.reference, "refund", 900);
  await report(paid.reference);
  const [pending] = await site.staff("money.alerts", {});
  assert.isDefined(pending);
  expect(pending.words).toContain("£3.00");
  expect(pending.words).toContain("currency");
  expect(pending.words).not.toContain("give the rest back");

  await site.advance(3 * day);
  await report(null);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await site.bank.payments()).toHaveLength(2);
  expect(await site.bank.refunds()).toHaveLength(2);
});

it("waits for a consistent provider report before sending the rest of a refund", async () => {
  const { site, buyer, report } = await school();
  const id = await buyer.buy({ amount: 1200 });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "refund", 300);
  await report(paid.reference);
  await buyer.refund(id);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  expect((await site.staff("money.payment", { id })).transfers).toEqual([]);

  await report(null);
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }, { minorUnits: 900 }]);
  expect((await site.staff("money.payment", { id })).transfers).toMatchObject([
    { amount: money(300) },
    { amount: money(900) },
  ]);
  expect(await buyer.payment(id)).toMatchObject({ status: "refunded", refunded: money(1200) });
});

it("waits for bank history to confirm a refund when the reply names the wrong currency", async () => {
  const site = await openSite({
    bankIs: (bank) => ({
      refund: (asked) =>
        Effect.map(bank.refund(asked), (reply) =>
          reply.state === "done"
            ? { ...reply, amount: { ...reply.amount, currency: "INR" } }
            : reply,
        ),
    }),
  });
  const id = await browserOf(site, "asha").buy({ amount: 1200 });
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(300),
    keep: true,
    once: "late",
  });
  await site.settleDown();
  const [sent] = await site.bank.refunds();
  assert(sent);
  expect((await site.staff("money.payment", { id })).transfers).toEqual([]);

  await site.staff("money.prepare_refund", { payment: id, left: null });
  expect((await site.staff("money.payment", { id })).transfers).toMatchObject([
    { reference: sent.id, amount: money(300), at: sent.at },
  ]);
});

it("does not count a dashboard refund twice when a lookup reports the wrong currency", async () => {
  let mistaken = true;
  const site = await openSite({
    bankIs: (bank) => ({
      lookRefund: (asked) =>
        mistaken
          ? Effect.succeed({
              state: "done",
              amount: { minorUnits: 300, currency: "INR" },
              at: new Date("2027-03-10T09:00:00Z"),
            })
          : bank.lookRefund(asked),
    }),
  });
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ amount: 1200 });
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(300),
    keep: true,
    once: "late",
  });
  await site.settleDown();
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "refund", 300);
  await site.hourly();
  expect((await site.staff("money.payment", { id })).left).toEqual(money(900));

  mistaken = false;
  await site.bank.feel({ refunds: "done" });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  expect(await buyer.payment(id)).toMatchObject({ refunded: money(300) });
});
