import { expect, it } from "vitest";

import { browserOf, checkBooks } from "../people.ts";
import { openMarket } from "../seller.ts";
import { day, money } from "../site.ts";

const titles = (payments: readonly { readonly title: string; readonly state: string }[]) =>
  payments.map(({ title, state }) => `${title}: ${state}`);

it("takes the money of one order in several payments, and tells the shop of each", async () => {
  const { site, sell, latest } = await openMarket();
  const asha = browserOf(site, null, "guest-1");
  const first = await sell("deposit", 3000);
  // A better price before they pay, and still one payment.
  const deposit = await sell("deposit", 2500);
  expect(deposit.id).toBe(first.id);
  const rest = await sell("rest", 7500);
  expect(rest.id).not.toBe(deposit.id);
  expect(titles(latest())).toEqual(["The deposit: open", "The rest: open"]);

  await asha.payAt(deposit.url);
  expect(titles(latest())).toEqual(["The deposit: paid", "The rest: open"]);
  await site.staff("money.record", {
    payment: rest.id,
    way: "transfer",
    day: "2027-03-10",
    buyer: null,
  });
  expect(latest()).toMatchObject([
    { id: deposit.id, state: "paid", amount: 2500, way: null, refunded: 0 },
    { id: rest.id, state: "paid", amount: 7500, way: "transfer", refunded: 0 },
  ]);
  // The deposit is paid, so asking again leads to where they go once they have.
  expect((await sell("deposit", 2500)).url).toContain("/thanks");
});

it("says how much of an order went back, and who took it", async () => {
  const { site, sell, latest } = await openMarket();
  const { id, url } = await sell("whole", 10_000);
  await browserOf(site, null, "guest-1").payAt(url);
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(1000),
    keep: true,
    once: "late",
  });
  expect(latest()).toMatchObject([
    { refunded: 1000, goingBack: 1000, takenOutside: 0, isCancelled: false },
  ]);
  await site.settleDown();
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 4000);
  await site.advance(day);
  expect(latest()).toMatchObject([
    { refunded: 5000, goingBack: 0, takenOutside: 4000, isCancelled: false },
  ]);
  const dispute = (await site.bank.refunds()).find(({ why }) => why === "dispute");
  await site.bank.decide(dispute?.id ?? "", "won");
  await site.advance(day);
  expect(latest()).toMatchObject([{ refunded: 1000, goingBack: 0, takenOutside: 0 }]);
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(latest()).toMatchObject([{ refunded: 10_000, isCancelled: true }]);
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
});

it("gives money back if the things of its order are gone, and never keeps it because of the shop", async () => {
  const { site, stall, sell, latest } = await openMarket();
  const asha = browserOf(site, null, "guest-1");
  const deposit = await sell("deposit", 2500);
  await asha.payAt(deposit.url);
  const rest = await sell("rest", 7500);
  const checkout = asha.checkoutIn(await asha.agree(rest.url)) ?? "";
  stall.isEmpty = true;
  await expect(sell("extra", 500)).rejects.toMatchObject({ code: "full" });
  await site.bank.pay(checkout);
  await asha.get(`${new URL(rest.url).pathname}/back`);
  await site.settleDown();
  expect(latest()).toMatchObject([
    { state: "paid", refunded: 0 },
    { state: "paid", refunded: 7500, isCancelled: false },
  ]);
  await site.call("payments.refund", {
    payment: deposit.id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(latest()).toMatchObject([{ refunded: 2500, isCancelled: true }, { refunded: 7500 }]);
  expect(site.failures).toEqual([]);
});

it("compares the payments of others if one breaks, and tells staff", async () => {
  const { site, stall, sell } = await openMarket();
  const asha = browserOf(site, null, "guest-1");
  for (const once of ["first", "second"]) await asha.payAt((await sell(once, 5000)).url);
  const [one, other] = await site.bank.payments();
  stall.breaksWith = 700;
  await site.bank.takeBack(one?.reference ?? "", "dispute", 700);
  await site.bank.takeBack(other?.reference ?? "", "dispute", 900);
  await site.hourly();
  const taken = async () =>
    (await site.rows("SELECT amount FROM payments_refunds ORDER BY amount")).map(
      ({ amount }) => amount,
    );
  expect(await taken()).toEqual([900]);
  const words = async () => (await site.staff("money.alerts", {})).map((alert) => alert.words);
  expect((await words()).join()).toContain("Something went wrong in Pakshi");
  stall.breaksWith = 0;
  await site.advance(day);
  expect(await taken()).toEqual([700, 900]);
  expect((await words()).join()).not.toContain("Something went wrong in Pakshi");
});

it("tells the site of a payment that the shop says nothing about", async () => {
  const { site, sell } = await openMarket();
  await browserOf(site, null, "guest-1").payAt((await sell("deposit", 2500)).url);
  expect(site.events).toMatchObject([
    { name: "payment.paid", event: { payment: { title: "The deposit" } } },
  ]);
});

it("honours a paid order when the buyer corrects their email before the bank replies", async () => {
  const { site, sell, stall, latest } = await openMarket();
  const asha = browserOf(site, null, "guest-1");
  const first = await sell("deposit", 3000);
  const checkout = asha.checkoutIn(await asha.agree(first.url));
  if (!checkout) throw new Error("Missing order checkout");
  await site.bank.pay(checkout);
  stall.email = "asha@work.example";
  const resumed = await sell("deposit", 3000);
  await site.advance(day);
  expect(await site.bank.refunds()).toEqual([]);
  expect(latest()).toMatchObject([{ id: first.id, state: "paid", amount: 3000 }]);
  expect(resumed.url).toContain("/thanks");
});

it("preserves the original order price while the bank cannot confirm a payment", async () => {
  const { site, sell, latest } = await openMarket();
  const buyer = browserOf(site, null, "guest-1");
  const initial = await sell("deposit", 3000);
  const page = buyer.checkoutIn(await buyer.agree(initial.url));
  await site.bank.pay(page ?? "");
  await site.bank.feel({ answers: false });
  await expect(sell("deposit", 4500)).rejects.toMatchObject({ code: "condition" });
  await site.bank.feel({ answers: true });
  await buyer.get(new URL(initial.url).pathname + "/back");
  expect(latest()).toMatchObject([{ id: initial.id, amount: 3000, state: "paid" }]);
  expect(await site.bank.refunds()).toEqual([]);
});
