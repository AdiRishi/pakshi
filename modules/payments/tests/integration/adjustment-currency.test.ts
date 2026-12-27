import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, money, openSite } from "../site.ts";

async function school() {
  let currency = "GBP";
  const site = await openSite({
    bankIs: (bank) => ({
      takenBack: (payment) =>
        Effect.map(bank.takenBack(payment), (all) =>
          all.map((item) => ({ ...item, amount: { ...item.amount, currency } })),
        ),
    }),
  });
  const reportIn = async (code: string) => {
    currency = code;
    await site.hourly();
  };
  return { site, buyer: browserOf(site, "asha"), reportIn };
}

it("counts a dashboard refund once after the provider corrects its currency", async () => {
  const { site, buyer, reportIn } = await school();
  const id = await buyer.buy({ amount: 1200, title: "Club", every: "month" });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "refund", 300);

  await reportIn("INR");
  expect(await buyer.payment(id)).toMatchObject({ status: "paid", refunded: null });
  expect((await site.staff("money.payment", { id })).left).toEqual(money(1200));
  const memberships = () =>
    site.staff("money.memberships", { search: "asha", show: "running", cursor: null });
  expect((await memberships()).items).toMatchObject([{ state: "active" }]);

  await reportIn("GBP");
  await site.hourly();
  expect((await memberships()).items).toMatchObject([{ state: "paused" }]);
  expect(await buyer.payment(id)).toMatchObject({ refunded: money(300) });
  expect((await site.staff("money.payment", { id })).left).toEqual(money(900));
});

it("keeps a dispute open until the bank confirms the win in the payment currency", async () => {
  const { site, buyer, reportIn } = await school();
  const id = await buyer.buy({ amount: 1200 });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "dispute", 300);
  await site.hourly();
  const [dispute] = await site.bank.refunds();
  assert.isDefined(dispute);
  await site.bank.decide(dispute.id, "won");

  await reportIn("INR");
  expect((await site.staff("money.payment", { id })).left).toEqual(money(900));
  expect(await site.staff("money.alerts", {})).toHaveLength(1);

  await reportIn("GBP");
  expect((await site.staff("money.payment", { id })).left).toEqual(money(1200));
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("keeps a missing sale open when its reported refund is in another currency", async () => {
  const { site, buyer, reportIn } = await school();
  const restore = await site.backUp();
  await buyer.buy({ amount: 1200, title: "Course" });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await restore();
  await site.hourly();
  const alerts = await site.staff("money.alerts", {});
  expect(alerts).toHaveLength(1);

  await site.bank.takeBack(paid.reference, "refund", 1200);
  await reportIn("INR");
  expect(await site.staff("money.alerts", {})).toEqual(alerts);
  await reportIn("GBP");
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("waits for a consistent provider report before sending the rest of a refund", async () => {
  const { site, buyer, reportIn } = await school();
  const id = await buyer.buy({ amount: 1200 });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "refund", 300);
  await reportIn("INR");
  await buyer.refund(id);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);

  await reportIn("GBP");
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }, { minorUnits: 900 }]);
  expect(await buyer.payment(id)).toMatchObject({ status: "refunded", refunded: money(1200) });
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
