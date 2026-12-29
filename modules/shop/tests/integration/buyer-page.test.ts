import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { day, openShop, pounds } from "../site.ts";
import { splitOrder } from "../split-order.ts";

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

it("checks a pending balance with the bank after a missed refusal without charging again", async () => {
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

  await shop.bankAnswers(false);
  await shop.advance(2 * day);
  await shop.bankAnswers(true);
  const shared = browserOf(shop, "another");
  const saved = await shared.order(id);
  assert.isNotNull(saved);
  expect(saved.toPay).toBeNull();
  expect((await shared.get(order.url)).html).not.toContain(balance);
  expect((await page()).text).toContain("Awaiting confirmation £90.00");

  const { checkUrl } = saved;
  assert.isOk(checkUrl);
  expect(pending.html).toContain(`action="${checkUrl}"`);
  expect(checkUrl).not.toContain("/pakshi/pay/");
  const checked = await guest.send(checkUrl, {});
  expect(checked.location).toBe(new URL(order.url).pathname);
  const refused = await page();
  expect(refused.text).toMatch(/Payment declined.*£30\.00.*£90\.00.*retry/u);
  expect(refused.html).toContain(balance);
  await guest.send(checkUrl, {});
  expect(await guest.order(id)).toMatchObject({
    checkUrl: null,
    paid: pounds(3000),
    checking: pounds(0),
    declined: true,
    toPay: { url: balance, amount: pounds(9000) },
  });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }]);
});

it("only checks an uncertain payment through a current order link on the shop site", async () => {
  const { shop, buyer, id, link } = await splitOrder();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(link.url);
  const old = (await buyer.order(id))?.checkUrl;
  assert.isOk(old);
  await shop.staff("orders.new_link", { id });
  await shop.bankAnswers(true);
  expect((await buyer.send(old, {})).status).toBe(404);

  const check = (await buyer.order(id))?.checkUrl;
  assert.isOk(check);
  const outside = await shop.fetchPage(
    new Request(check, {
      method: "POST",
      headers: { Origin: "https://elsewhere.example" },
      body: new FormData(),
    }),
    { visitor: { guest: "sophie", session: null, address: "192.0.2.1", preview: null } },
  );
  expect(outside.status).toBe(403);
  expect(await buyer.order(id)).toMatchObject({
    checking: pounds(9000),
    paid: pounds(3000),
    toPay: null,
  });
  await buyer.send(check, {});
  expect(await buyer.order(id)).toMatchObject({
    checking: pounds(0),
    paid: pounds(12000),
    checkUrl: null,
    toPay: null,
  });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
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

  const friend = browserOf(shop, "friend", "friend");
  const shared = await friend.get(order.toPay.url);
  expect(shared.text).toContain("Pay £90.00");
  expect(shared.html).not.toContain(new URL(order.url).pathname);
  expect(shared.text).not.toContain("Mill Street");

  const before = shop.emails.length;
  const { bank } = await friend.agree(order.toPay.url);
  if (!bank) throw new Error("No bank page");
  await shop.pay(bank);
  const back = await friend.comeBack(order.toPay.url);
  expect(back.location ?? back.html).not.toContain(new URL(order.url).pathname);
  expect((await friend.get(order.toPay.url)).html).not.toContain(new URL(order.url).pathname);
  expect(shop.emails.slice(before)).toContainEqual(
    expect.objectContaining({
      to: "asha@home.example",
      text: expect.stringContaining(order.url),
    }),
  );
  const beforeRefund = shop.emails.length;
  await shop.staff("orders.cancel", { id: order.id });
  await shop.settle();
  const refunds = shop.emails.slice(beforeRefund);
  expect(refunds).toHaveLength(2);
  for (const refund of refunds) {
    expect(refund.to).toBe("asha@home.example");
    expect(refund.text).toContain(order.url);
    expect(refund.text).not.toContain("Mill Street");
  }
  const otherMail = shop.emails.slice(before).filter(({ to }) => to !== "asha@home.example");
  for (const { text } of otherMail) expect(text).not.toMatch(/\/pakshi\/order\/|Mill Street/u);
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

it("offers pickup only after staff mark the paid order ready and stops after collection", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const buyer = browserOf(shop, "buyer");
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  const order = await buyer.order(id);
  if (!order?.toPay) throw new Error("No balance link");
  const page = async () => (await buyer.get(order.url)).text;
  const { bank } = await buyer.agree(order.toPay.url);
  if (!bank) throw new Error("No bank page");
  await shop.pay(bank);
  await buyer.comeBack(order.toPay.url);
  const paid = await page();
  expect(paid).toContain("Paid £120.00");
  expect(paid).not.toContain("Show your order number");
  await shop.staff("orders.ready", { id });
  await shop.settle();
  expect(shop.emails.at(-1)?.text).toContain(order.url);
  expect(await page()).toMatch(/Collect it in Hebden .*Show your order number .*1001/u);
  await shop.staff("orders.collected", { id });
  const collected = await page();
  expect(collected).toContain("You have collected your order");
  expect(collected).not.toMatch(
    /Show your order number|Parcel 1|Tracking number|Collect it in Hebden/u,
  );
});

it("asks consent to a larger deposit even when the order total is unchanged", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const guest = browserOf(shop, "guest");
  await guest.add(coat.ids["M"] ?? "");
  const url = await guest.checkout();
  const before = await guest.get(url);
  await shop.staff("ways_to_pay.save_deposit", { from: 2500, rate: 5000 });
  const changed = await guest.fill(url, before, { delivery: "post" });
  expect(changed.text).toMatch(/due today.*£30\.00.*£60\.00/iu);
  expect(changed.text).toMatch(/I accept.*£60\.00.*today/u);
  expect(changed.text).not.toContain("new total");
  expect((await guest.fill(url, changed, { delivery: "post" })).location).toBeNull();
  const { bank } = await guest.pressPay(url, changed, { delivery: "post", acceptedChanges: "yes" });
  expect(bank).not.toBeNull();
  await shop.pay(bank ?? "");
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 6000 }]);
});

it.each(["pending", "declined"])(
  "shows the hold ahead of a %s balance on the order page",
  async (outcome) => {
    const { shop, buyer, id, link } = await splitOrder();
    const { bank } = await buyer.agree(link.url);
    assert.isOk(bank);
    await shop.pay(bank, { days: outcome === "pending" ? 1 : 0, bounces: true });
    await buyer.comeBack(link.url);
    await shop.takeBack(500);
    const order = await buyer.order(id);
    assert.isOk(order);
    expect(order).toMatchObject({ news: "held", toPay: null, checkUrl: null });
    const page = await buyer.get(order.url);
    expect(page.text).toContain("Your order is on hold");
    expect(page.text).not.toMatch(/checking your payment|Payment declined|retry|Check status/iu);
  },
);

it("waits for a hold to clear before inviting the buyer to collect a packed order", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [6000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  await shop.staff("orders.ready", { id, canTakeBack: true });
  await shop.takeBack(500);
  await shop.advance(60_000);
  const held = await buyer.order(id);
  assert.isOk(held);
  expect(held).toMatchObject({ news: "held", toPay: null, collect: { isReady: false } });
  const page = await buyer.get(held.url);
  expect(page.text).toContain("Disputed £5.00");
  expect(page.text).not.toMatch(
    /Your order is ready|You can collect it here|Show your order number|Check status/u,
  );
  const invitations = () =>
    shop.emails.filter(({ text }) => text.includes("Show your order number"));
  expect(invitations()).toHaveLength(0);

  const [dispute] = await shop.refunds();
  assert.isOk(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  await shop.advance(60_000);
  expect(await buyer.order(id)).toMatchObject({ news: "ready", collect: { isReady: true } });
  expect((await buyer.get(held.url)).text).toContain("Your order is ready");
  expect(invitations()).toHaveLength(1);
});
