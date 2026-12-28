import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { openShop } from "../site.ts";

async function staffLink(deposit: number | null) {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { title: "Coat", sizes: { M: [12000, 0] } });
  const variant = coat.ids["M"] ?? "";
  await shop.staff("stock.expect", {
    id: "coats",
    variant,
    day: "2027-03-17",
    units: 1,
    sells: true,
  });
  const id = crypto.randomUUID();
  const { revision } = await shop.staff("orders.save_draft", {
    id,
    revision: 0,
    market: "default",
    language: "en-GB",
    accountId: null,
    name: "Sophie Bell",
    email: "sophie@home.example",
    phone: null,
    address: {
      country: "GB",
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
    },
    items: [{ variant, quantity: 1 }],
    code: null,
    delivery: "post",
    payBy: "online",
    deposit,
  });
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const { url } = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  assert.isOk(url);
  return { shop, url, visitor: browserOf(shop, "payer") };
}

it.each([null, 3000])(
  "explains expiry on opening or submitting a staff link with deposit %s",
  async (deposit) => {
    const { shop, url, visitor } = await staffLink(deposit);
    const before = await visitor.get(url);
    await shop.advance(aWhile);
    for (const page of [await visitor.get(url), await visitor.fill(url, before, {})]) {
      expect(page.location).toBeNull();
      expect(page.text).toMatch(/expired.*new payment link/iu);
      expect(page.html).not.toMatch(/Sophie|sophie@home|Mill Street|pakshi\/order\/|<form|£/u);
    }
    expect(await shop.paymentsAtBank()).toEqual([]);
  },
);

it("shows the stock date agreed for the payment without sharing the buyer's details", async () => {
  const { shop, url, visitor } = await staffLink(null);
  await shop.staff("stock.reschedule", {
    id: "coats",
    from: "2027-03-17",
    day: "2027-03-24",
    tellBuyers: false,
  });
  const page = await visitor.get(url);
  expect(page.text).toMatch(/17 March 2027.*Pay £120\.00/u);
  expect(page.html).not.toMatch(/Sophie|sophie@home|Mill Street|pakshi\/order\//u);
});

it("keeps a submitted payment in progress and then shows its receipt after the reservation ends", async () => {
  const { shop, url, visitor } = await staffLink(3000);
  const { bank } = await visitor.agree(url);
  assert.isOk(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await visitor.comeBack(url);
  await shop.advance(aWhile);
  const status = await visitor.get(url);
  expect(status.location).toMatch(/\/back$/u);
  const waiting = await visitor.get(status.location ?? "");
  expect(waiting.text).toContain("Check status");
  await shop.bankAnswers(true);
  await visitor.comeBack(url);
  expect((await visitor.get(url)).text).toMatch(/Deposit received £30\.00.*Balance £90\.00/u);
});

it("returns an expired storefront payment to the original checkout", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const guest = browserOf(shop, "guest");
  await guest.add(coat.ids["M"] ?? "");
  const checkout = await guest.checkout();
  const { url } = await guest.pressPay(checkout, await guest.get(checkout), { delivery: "post" });
  await shop.advance(aWhile);
  expect((await guest.get(url)).location).toBe(new URL(checkout).pathname);
});

it("pauses the shared balance and hides the reason until the shop can take payment again", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const buyer = browserOf(shop, "buyer");
  await buyer.add(coat.ids["M"] ?? "");
  const deposit = await buyer.goToPay({ delivery: "post" });
  assert.isOk(deposit.bank);
  await shop.pay(deposit.bank);
  const id = await buyer.orderAt(await buyer.comeBack(deposit.url));
  const balance = (await buyer.order(id))?.toPay;
  assert.isOk(balance);
  const friend = browserOf(shop, "friend");
  const offer = await friend.get(balance.url);
  await shop.takeBack(500);
  for (const page of [
    await friend.get(balance.url),
    await friend.fill(balance.url, offer, {}),
    await friend.get(balance.url + "/go"),
    await friend.get(deposit.url),
  ]) {
    expect(page.text).toContain("on hold");
    expect(page.html).not.toMatch(/dispute|£90\.00|<form|\/pakshi\/order\/|@home.example/iu);
  }
  const [dispute] = await shop.refunds();
  assert.isOk(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  expect((await friend.get(balance.url)).text).toContain("Pay £90.00");
});
