import { expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { day, openShop } from "../site.ts";

it("shows the old and new order totals and the new deposit before asking for consent", async () => {
  const shop = await openShop();
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { title: "Shirt", sizes: { S: [3000, 2] } });
  const coat = await addProduct(shop, { title: "Coat", sizes: { M: [5600, 1] } });
  const guest = browserOf(shop, "guest");
  await guest.add(shirt.ids["S"] ?? "", 2);
  await guest.add(coat.ids["M"] ?? "");
  const url = await guest.checkout();
  const before = await guest.get(url);
  expect(before.text).toContain("Pay £29.00 deposit");

  await coat.changePrices({ M: 6000 });
  const changed = await guest.fill(url, before, { delivery: "post" });
  expect(changed.location).toBeNull();
  expect(changed.text).toContain("£116.00");
  expect(changed.text).toContain("I accept the new total of £120.00");
  expect(changed.text).toMatch(/Balance.*£90\.00.*Due today £30\.00.*Pay £30\.00 deposit/u);
  expect(changed.html).toContain('value="asha@home.example"');
});

it("keeps the full cash amount at the door even when online orders take a deposit", async () => {
  const shop = await openShop();
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await addDeliveries(shop);
  await allowCash(shop, { fee: 100 });
  const item = await addProduct(shop, { sizes: { S: [12000, 1] } });
  const guest = browserOf(shop, "guest");
  await guest.add(item.ids["S"] ?? "");
  const url = await guest.checkout();
  const cash = await guest.fill(url, await guest.get(url), {
    delivery: "post",
    payBy: "cash",
    looks: "yes",
  });
  expect(cash.text).toContain("Order for £121.00");
  expect(cash.text).not.toMatch(/Pay .*deposit|£30\.00|£90\.00/iu);
});

it("offers a status check while a balance is pending and a retry only after refusal", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const guest = browserOf(shop, "guest");
  await guest.add(coat.ids["M"] ?? "");
  const id = await guest.buy({ delivery: "collect" });
  const order = await guest.order(id);
  if (!order?.toPay) throw new Error("No balance link");
  const balance = order.toPay.url;
  const page = () => guest.get(order.url);
  const receipt = await page();
  expect(receipt.text).toMatch(/Deposit received £30\.00 Balance £90\.00/u);
  expect(receipt.text).not.toContain("at the door");

  const { bank } = await guest.agree(balance);
  if (!bank) throw new Error("No bank page");
  await shop.pay(bank, { days: 1, bounces: true });
  await guest.comeBack(balance);
  const pending = await page();
  expect(pending.text).toMatch(/Awaiting confirmation £90\.00 Check status/u);
  expect(pending.html).not.toContain(balance);

  await shop.advance(2 * day);
  const refused = await page();
  expect(refused.text).toMatch(/Payment declined.*£30\.00.*£90\.00.*retry/u);
  expect(refused.html).toContain(balance);
});

it("keeps the private order link off a balance bill shared with another payer", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const buyer = browserOf(shop, "buyer");
  await buyer.add(coat.ids["M"] ?? "");
  const order = await buyer.order(await buyer.buy({ delivery: "post" }));
  if (!order?.toPay) throw new Error("No balance bill");
  const own = await buyer.get(order.toPay.url);
  expect(own.html).toContain(order.url);

  const shared = await browserOf(shop, "friend").get(order.toPay.url);
  expect(shared.text).toContain("Pay £90.00");
  expect(shared.html).not.toContain(new URL(order.url).pathname);
  expect(shared.text).not.toContain("Mill Street");
});

it("withdraws the deposit receipt and the remaining price on a cancelled order", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const buyer = browserOf(shop, "buyer");
  await buyer.add(coat.ids["M"] ?? "");
  const { url, bank } = await buyer.goToPay({ delivery: "post" });
  if (!bank) throw new Error("No deposit payment");
  await shop.pay(bank);
  const id = await buyer.orderAt(await buyer.comeBack(url));
  const order = await buyer.order(id);
  if (!order?.toPay) throw new Error("No balance bill");
  const other = browserOf(shop, "another");
  expect((await other.get(url)).text).toContain("£90.00");
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  for (const address of [url, order.toPay.url]) {
    const page = await other.get(address);
    expect(page.text).not.toMatch(/£90\.00|This order is paid/u);
    expect((await other.agree(address)).bank).toBeNull();
  }
});
