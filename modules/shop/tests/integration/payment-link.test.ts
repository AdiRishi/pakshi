import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { day, openShop, pounds } from "../site.ts";
import { splitOrder } from "../split-order.ts";

async function staffLink(deposit: number | null) {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { title: "Coat", sizes: { M: [12000, 0], L: [13800, 1] } });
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
  return { shop, id, url, visitor: browserOf(shop, "payer"), large: coat.ids["L"] ?? "" };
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

it.each([
  { deposit: null, price: "£120.00" },
  { deposit: 3000, price: "£30.00" },
])(
  "returns a declined staff payment to the same $price offer for a safe retry",
  async ({ deposit, price }) => {
    const { shop, visitor, url } = await staffLink(deposit);
    shop.useAccount("test:pretend");
    const { bank } = await visitor.agree(url);
    assert.isOk(bank);
    await shop.pay(bank, { bounces: true });
    const back = await visitor.comeBack(url);
    expect(back.location).toBe(new URL(url).pathname);
    const offer = await visitor.get(url);
    expect(offer.text).toContain("declined");
    expect(offer.text).toContain("Pay " + price);
    expect(offer.html).not.toMatch(/Sophie|sophie@home|Mill Street|pakshi\/order\//u);
    shop.useAccount("pretend");
    const retry = await visitor.agree(url);
    assert.isOk(retry.bank);
    await shop.pay(retry.bank);
    await visitor.comeBack(url);
    expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: deposit ?? 12000 }]);
    expect((await visitor.get(url)).text).not.toMatch(/declined|Pay £/u);
  },
);

it.each([
  { previous: "test:pretend", current: "pretend", isTest: false, orders: 1, total: 12000 },
  { previous: "pretend", current: "test:pretend", isTest: true, orders: 0, total: 0 },
])(
  "retries an abandoned $previous checkout on $current and returns the late duplicate",
  async ({ previous, current, isTest, orders, total }) => {
    const { shop, id, visitor, url } = await staffLink(null);
    shop.useAccount(previous);
    await shop.bankCloses(false);
    const first = await visitor.agree(url);
    assert.isOk(first.bank);
    const friend = browserOf(shop, "friend");
    const other = await friend.agree(url);
    assert.isOk(other.bank);
    await shop.pay(other.bank, { bounces: true });
    await friend.comeBack(url);
    shop.useAccount(current);
    const retry = await visitor.agree(url);
    assert.isOk(retry.bank);
    await shop.pay(retry.bank);
    await visitor.comeBack(url);
    const { payment } = await shop.staff("orders.get", { order: id });
    assert.isOk(payment);
    const detail = await shop.staff("money.payment", { id: payment });
    expect(detail.attempts).toContainEqual(
      expect.objectContaining({ id: first.bank, state: "late" }),
    );
    shop.useAccount(previous);
    await shop.pay(first.bank);
    await shop.compareWithBank();
    expect(await shop.refunds()).toMatchObject([
      { payment: `checkout/${first.bank}`, minorUnits: 12000 },
    ]);
    expect(await shop.staff("money.payment", { id: payment })).toMatchObject({
      isTest,
      reference: `checkout/${retry.bank}`,
      refunds: [{ amount: pounds(12000), state: "done" }],
    });
    expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
      orders,
      total: pounds(total),
      refunded: pounds(0),
    });
  },
);

it("returns to the original staff offer without claiming a refusal when the payer leaves the bank", async () => {
  const { shop, visitor, url } = await staffLink(3000);
  const { bank } = await visitor.agree(url);
  assert.isOk(bank);
  expect((await visitor.comeBack(url)).location).toBe(new URL(url).pathname);
  const offer = await visitor.get(url);
  expect(offer.text).toContain("Pay £30.00 deposit");
  expect(offer.text).not.toContain("declined");
  const retry = await visitor.agree(url);
  assert.isOk(retry.bank);
  await shop.pay(retry.bank);
  await visitor.comeBack(url);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }]);
});

it("explains a declined forwarded balance without sending the payer to the buyer's order", async () => {
  const { shop, id, visitor, url } = await staffLink(3000);
  const first = await visitor.agree(url);
  assert.isOk(first.bank);
  await shop.pay(first.bank);
  await visitor.comeBack(url);
  const balance = (await visitor.order(id))?.toPay;
  assert.isOk(balance);
  const friend = browserOf(shop, "friend");
  const { bank } = await friend.agree(balance.url);
  assert.isOk(bank);
  await shop.pay(bank, { bounces: true });
  expect((await friend.comeBack(balance.url)).location).toBe(new URL(balance.url).pathname);
  const offer = await friend.get(balance.url);
  expect(offer.text).toMatch(/declined.*Pay £90\.00/u);
  expect(offer.html).not.toMatch(/Sophie|sophie@home|Mill Street|pakshi\/order\//u);
  expect((await visitor.get(url)).text).not.toContain("declined");
});

it("checks a missed refusal on a reopened balance link and lets the payer retry once", async () => {
  const { shop, link } = await splitOrder();
  const friend = browserOf(shop, "friend");
  const { bank } = await friend.agree(link.url);
  assert.isOk(bank);
  await shop.pay(bank, { days: 1, bounces: true });
  await friend.comeBack(link.url);
  await shop.bankAnswers(false);
  await shop.advance(2 * day);
  await shop.bankAnswers(true);

  const pending = await friend.get(link.url);
  expect(pending.text).toContain("Your payment is on its way");
  const check = /href="([^"]+)"[^>]*>Check status<\/a>/u.exec(pending.html)?.[1];
  assert.isOk(check);
  const checked = await friend.get(check);
  const offer = checked.location ? await friend.get(checked.location) : checked;
  expect(offer.text).toMatch(/declined.*Pay £90\.00/u);
  for (const page of [pending, offer])
    expect(page.html).not.toMatch(/Asha|asha@home|Mill Street|pakshi\/order\//u);

  const retry = await friend.agree(link.url);
  assert.isOk(retry.bank);
  await shop.pay(retry.bank);
  await friend.comeBack(link.url);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
});

it.each(["paid", "aborted", "declined"])(
  "shows the revised total on both links after the first staff payment attempt was %s",
  async (outcome) => {
    const { shop, id, visitor, url, large } = await staffLink(null);
    if (outcome !== "paid") {
      const attempt = await visitor.agree(url);
      assert.isOk(attempt.bank);
      if (outcome === "declined") await shop.pay(attempt.bank, { bounces: true });
      await visitor.comeBack(url);
    }
    const first = await visitor.agree(url);
    assert.isOk(first.bank);
    await shop.pay(first.bank);
    await visitor.comeBack(url);
    const { lines, revision } = await shop.staff("orders.get", { order: id });
    const change = { id, revision, line: lines[0]?.id ?? "", variant: large };
    const { reviewed } = await shop.staff("orders.review_revision", change);
    await shop.staff("orders.apply_revision", { ...change, reviewed, buyerApproved: true });
    await shop.settle();
    const balance = (await visitor.order(id))?.toPay;
    assert.isOk(balance);
    const old = await visitor.get(url);
    const next = await visitor.get(balance.url);
    for (const page of [old, next]) {
      expect(page.text).toMatch(/Order total £138\.00.*Paid £120\.00.*£18\.00/u);
      expect(page.text).not.toMatch(/This order is paid|deposit|declined/iu);
      expect(page.html).not.toMatch(/Sophie|sophie@home|Mill Street|pakshi\/order\//u);
    }
    expect(old.html).not.toContain("<form");
    expect(next.text).toContain("Pay £18.00");
  },
);

it.each(["aborted", "declined"])(
  "returns a storefront buyer to their checkout when payment is %s",
  async (outcome) => {
    const shop = await openShop();
    await addDeliveries(shop);
    const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
    const buyer = browserOf(shop, "guest");
    await buyer.add(coat.ids["M"] ?? "");
    const checkout = await buyer.checkout();
    const { url, bank } = await buyer.pressPay(checkout, await buyer.get(checkout), {
      delivery: "post",
    });
    assert.isOk(bank);
    if (outcome === "declined") await shop.pay(bank, { bounces: true });
    expect((await buyer.comeBack(url)).location).toBe(new URL(checkout).pathname);
    expect((await buyer.get(checkout)).text).toContain("Pay £120.00");
  },
);

it.each([
  { result: "declined", amounts: [3000] },
  { result: "paid", amounts: [3000, 9000] },
])(
  "checks a $result balance payment while a shared link is on hold",
  async ({ result, amounts }) => {
    const { shop, buyer, id, link } = await splitOrder();
    const friend = browserOf(shop, "friend");
    const { bank } = await friend.agree(link.url);
    assert.isOk(bank);
    await shop.pay(bank, { days: 1, bounces: result === "declined" });
    await friend.comeBack(link.url);
    await shop.takeBack(500);
    await shop.bankAnswers(false);
    await shop.advance(2 * day);
    await shop.bankAnswers(true);
    expect(await buyer.order(id)).toMatchObject({ news: "held", checking: pounds(9000) });

    const pending = await friend.get(link.url);
    const check = /href="([^"]+)"[^>]*>Check status<\/a>/u.exec(pending.html)?.[1];
    assert.isOk(check);
    const checked = await friend.get(check);
    for (const page of [pending, checked]) {
      expect(page.text).toContain("on hold");
      expect(page.html).not.toMatch(
        /dispute|£90\.00|<form|Asha|asha@home|Mill Street|pakshi\/order\//iu,
      );
    }
    expect(await buyer.order(id)).toMatchObject({ news: "held", checking: pounds(0), toPay: null });
    expect((await shop.paymentsAtBank()).map((payment) => payment.minorUnits)).toEqual(amounts);
  },
);
