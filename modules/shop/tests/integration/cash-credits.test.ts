import { placeIn } from "@repo/addresses";
import { assert, expect, it } from "vitest";

import { businessCheckout, destination, employee, employer } from "../business.ts";
import { addProduct, allowCash, browserOf, setDelivery, stockOf } from "../buyer.ts";
import { brokenRules } from "../order-rules.ts";
import { day, mira, openShop, pounds } from "../site.ts";

const verified = { staff: { ...mira, passedSecondStep: true } };

async function cashShop(seller = true) {
  const shop = await openShop({ seller });
  await setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Free delivery" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    notFor: [],
    price: { by: "order", price: pounds(0) },
    freeFrom: null,
  });
  await allowCash(shop);
  return shop;
}

it("keeps the second shirt refundable when staff cancel an exchange from one cash parcel", async () => {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const shirt = await addProduct(shop, { sizes: { S: [3000, 2], L: [3000, 1] } });
  await buyer.add(shirt.ids["S"] ?? "", 2);
  const id = await buyer.orderWithCash();
  await shop.staff("orders.send", { id, tracking: "pair" });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  const order = () => shop.staff("orders.get", { order: id });
  const [line] = (await order()).lines;
  assert.isDefined(line);
  const inspect = async (once: string) =>
    shop.staff("orders.inspect_return", {
      id,
      revision: (await order()).revision,
      once,
      parcel: 1,
      from: "buyer",
      things: [{ line: line.id, quantity: 1, restock: true }],
    });
  const { id: inspection } = await inspect("first");
  const input = { id, inspection, items: [{ line: line.id, variant: shirt.ids["L"] ?? "" }] };
  const { seen } = await shop.staff("orders.review_exchange", input, verified);
  const next = await shop.staff("orders.exchange", { ...input, once: "larger", seen }, verified);
  expect(await shop.staff("orders.prepare_cancel", next, verified)).toMatchObject({
    left: pounds(3000),
    wasByHand: true,
  });
  await shop.staff("orders.cancel", next, verified);
  await shop.settle();
  const second = await inspect("second");
  const request = { id, for: { kind: "return", inspection: second.id } } as const;
  const review = await shop.staff("orders.review_refund", request, verified);
  expect(review).toMatchObject({ amount: pounds(3000), tax: pounds(500) });
});

async function stockedShop(coats: number) {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const book = await shop.publishProduct(
    {},
    {
      title: "Book",
      variants: [{ id: "paper", price: pounds(2000), taxClass: "books" }],
    },
  );
  await shop.staff("stock.count", {
    once: "books",
    changes: [{ product: book.id, variant: "paper", revision: 0, from: 0, to: 2 }],
  });
  const coat = await addProduct(shop, { title: "Coat", sizes: { S: [2000, coats] } });
  return { shop, buyer, coat };
}

async function bookAndCoat(first: "Book" | "Coat" = "Book", coats = 1) {
  const { shop, buyer, coat } = await stockedShop(2);
  if (first === "Book") await buyer.add("paper");
  await buyer.add(coat.ids["S"] ?? "", coats);
  if (first === "Coat") await buyer.add("paper");
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  return { shop, buyer, id, get };
}

async function mixedResend(different: boolean, replacementOut = false) {
  const { shop, buyer, coat } = await stockedShop(4);
  const variant = coat.ids["S"] ?? "";
  await buyer.add("paper");
  await buyer.add(variant, different ? 1 : 2);
  if (different) {
    const shirt = await addProduct(shop, { title: "Shirt", sizes: { S: [2000, 2] } });
    await buyer.add(shirt.ids["S"] ?? "");
  }
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const lines = (await get()).lines;
  const item = lines.find((line) => line.title === "Coat");
  assert.isDefined(item);
  const items = lines
    .filter((line) => line.title !== "Book")
    .map(({ id: line, quantity }) => ({ line, quantity }));
  await shop.staff("orders.send", { id, items, tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.staff("orders.take_back", {
    id,
    from: "shelf",
    once: "remove",
    things: [{ line: item.id, quantity: 1, restock: true }],
  });
  if (replacementOut) {
    const line = items.find((one) => one.line !== item.id)?.line ?? item.id;
    await shop.staff("orders.send", { id, items: [{ line, quantity: 1 }], tracking: "RM2" });
  }
  const report = async (state: "delivered" | "lost" | "back") => {
    await shop.advance(day);
    const change = { id, parcel: 1, state, at: shop.now(), ...(state === "back" && { unfit: [] }) };
    await shop.staff("orders.report", change);
    await shop.staff("orders.report", change);
    await shop.settle();
  };
  await report("delivered");
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const stock = async () => (await stockOf(shop, coat.id))(variant);
  return { shop, buyer, id, get, items, stock, bills, report };
}

it.each([false, true])(
  "settles and returns both parts of a mixed resend once, distinct products %s",
  async (different) => {
    const { shop, buyer, id, get, items, stock, bills } = await mixedResend(different);
    const order = await get();
    expect(order).toMatchObject({ paidAt: null, paid: pounds(4000), due: pounds(2000) });
    expect(await buyer.order(id)).toMatchObject({
      due: pounds(2000),
      receipts: [{ parcel: 1, amount: pounds(4000) }],
    });
    expect(order.lines.filter((line) => line.title !== "Book")).toMatchObject(
      items.map(({ line, quantity }) => ({
        id: line,
        withBuyer: quantity,
        cancelled: 0,
        toSend: 0,
      })),
    );
    expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([
      { collect: "£20.00" },
    ]);
    expect(await stock()).toMatchObject({ stock: different ? 3 : 2, toSend: 0 });
    expect(await bills()).toMatchObject([
      { number: "INV-0001", gross: pounds(6000) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
      { number: "INV-0002", gross: pounds(2000), net: pounds(different ? 1667 : 1666) },
    ]);
    expect(shop.heard.filter(({ name }) => name === "order.paid")).toHaveLength(0);
    const inspect = {
      id,
      revision: order.revision,
      parcel: 1,
      once: "inspect",
      from: "buyer",
      things: items.map((item) => ({ ...item, restock: true })),
    } as const;
    await shop.staff("orders.inspect_return", inspect);
    await shop.staff("orders.inspect_return", inspect);
    expect(await stock()).toMatchObject({ stock: 4 });
    expect(await get()).toMatchObject({ paidAt: null, due: pounds(2000) });
    expect(shop.heard.filter(({ name }) => name === "order.paid")).toHaveLength(0);
    await expect(
      shop.staff("orders.report", { id, parcel: 1, state: "lost" }),
    ).rejects.toMatchObject({
      code: "condition",
    });
    const input = { id, for: { kind: "return", inspection: inspect.once } } as const;
    const review = await shop.staff("orders.review_refund", input, verified);
    expect(review).toMatchObject({
      amount: pounds(4000),
      tax: pounds(different ? 666 : 667),
      parts: [{ payment: order.payment, amount: pounds(4000) }],
    });
    const approve = { ...input, seen: review.seen, once: "both" };
    await shop.staff("orders.approve_refund", approve, verified);
    await shop.staff("orders.approve_refund", approve, verified);
    await shop.settle();
    expect(
      await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
    ).toMatchObject({ invoiced: pounds(8000), credited: pounds(6000), tax: pounds(0) });
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("settles a mixed resend only when the courier collects for the remaining book", async () => {
  const { shop, buyer, id, get } = await mixedResend(false);
  const receipts = () => shop.emails.filter(({ subject }) => /receipt/iu.test(subject));
  expect(receipts()).toMatchObject([
    { text: expect.stringMatching(/£40\.00[^]*To pay at the door: £20\.00/u) },
  ]);
  await shop.staff("orders.send", { id, tracking: null });
  expect((await get()).parcels.at(-1)).toMatchObject({ collect: pounds(2000) });
  await shop.advance(day);
  const report = { id, parcel: 2, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", report);
  await shop.staff("orders.report", report);
  await shop.settle();
  expect(await get()).toMatchObject({ paidAt: report.at, paid: pounds(6000), due: pounds(0) });
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(0),
    receipts: [
      { parcel: 1, amount: pounds(4000) },
      { parcel: 2, amount: pounds(2000) },
    ],
  });
  expect(receipts()).toHaveLength(2);
  expect(shop.heard.filter(({ name }) => name === "order.paid")).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it.each(["lost", "back"] as const)(
  "undoes a mixed resend once after a %s correction",
  async (state) => {
    const { shop, buyer, id, get, stock, bills, report } = await mixedResend(false);
    await report(state);
    expect(await get()).toMatchObject({ paidAt: null, paid: pounds(0), due: pounds(4000) });
    expect((await get()).lines.find((line) => line.title === "Coat")).toMatchObject({
      withBuyer: 0,
      cancelled: 1,
      toSend: 1,
    });
    expect(await stock()).toMatchObject({ stock: state === "lost" ? 1 : 3, toSend: 1 });
    expect(await bills()).toMatchObject([
      { number: "INV-0001" },
      { corrects: ["INV-0001"] },
      { number: "INV-0002" },
      { corrects: ["INV-0002"], gross: pounds(2000) },
    ]);
    await report("delivered");
    expect(await buyer.order(id)).toMatchObject({
      due: pounds(2000),
      receipts: [{ parcel: 1, amount: pounds(4000) }],
    });
    expect(await stock()).toMatchObject({ stock: 2, toSend: 0 });
    expect((await bills()).slice(4)).toMatchObject([{ number: "INV-0003", gross: pounds(2000) }]);
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("keeps cash due for the unsent book after the cancelled coat arrives", async () => {
  const { shop, buyer, id, get } = await bookAndCoat();
  const coat = (await get()).lines.find((line) => line.title === "Coat");
  assert.isDefined(coat);
  await shop.staff("orders.send", { id, items: [{ line: coat.id, quantity: 1 }], tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.cancel_parcel", { id, once: "lost", parcel: 1 });
  await shop.advance(day);
  const arrived = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", arrived);
  await shop.staff("orders.report", arrived);
  await shop.settle();
  const paid = () => shop.heard.filter(({ name }) => name === "order.paid");
  expect(await get()).toMatchObject({ paid: pounds(2000), paidAt: null, due: pounds(2000) });
  const order = await buyer.order(id);
  assert.isNotNull(order);
  expect(order).toMatchObject({
    due: pounds(2000),
    receipts: [{ amount: pounds(2000), parcel: 1 }],
  });
  const page = () => buyer.get(order.url);
  expect((await page()).text).toContain("To pay at the door £20.00");
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ collect: "£20.00" }]);
  expect(paid()).toHaveLength(0);
  expect(await brokenRules(shop)).toEqual({});
  await shop.staff("orders.send", { id, tracking: null });
  expect((await get()).parcels.at(-1)).toMatchObject({ collect: pounds(2000) });
  await shop.advance(day);
  const book = { id, parcel: 2, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", book);
  await shop.staff("orders.report", book);
  await shop.settle();
  expect(await get()).toMatchObject({ paidAt: book.at, paid: pounds(4000), due: pounds(0) });
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(0),
    receipts: [{ parcel: 1 }, { parcel: 2 }],
  });
  expect((await page()).text).not.toContain("To pay at the door");
  expect(paid()).toHaveLength(1);
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 2, state: "lost" });
  expect(await get()).toMatchObject({ paidAt: null, paid: pounds(2000), due: pounds(2000) });
});

it.each([
  { first: "Book", late: false },
  { first: "Coat", late: false },
  { first: "Book", late: true },
  { first: "Coat", late: true },
] as const)(
  "shares the £5 cancellation across one receipt with $first first, late $late",
  async ({ first, late }) => {
    const { shop, id, get } = await bookAndCoat(first, late ? 2 : 1);
    const items = (await get()).lines.map(({ id: line }) => ({ line, quantity: 1 }));
    await shop.staff("orders.send", { id, items, tracking: null });
    if (late) {
      await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
      await shop.staff("orders.cancel_parcel", { id, once: "lost", parcel: 1 });
      await shop.advance(day);
    }
    await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
    const { payment } = await get();
    assert.isNotNull(payment);
    const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
    const refund = { payment, left, seen, amount: pounds(500), keep: false, once: "share" };
    await shop.staff("money.refund", refund);
    await shop.staff("money.refund", refund);
    await shop.settle();
    // The first of two coats carries £3.34 VAT, a coat sold on its own £3.33. Each credits 42p.
    expect(
      await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
    ).toMatchObject({
      invoiced: pounds(late ? 10000 : 4000),
      credited: pounds(late ? 6500 : 500),
      tax: pounds(late ? 292 : 291),
    });
  },
);

async function partiallyCancelCash(late: boolean, issued: boolean) {
  const { shop, id, get } = await bookAndCoat();
  const item = (await get()).lines.find((line) => line.title === (late ? "Coat" : "Book"));
  assert.isDefined(item);
  await shop.staff("orders.send", { id, items: [{ line: item.id, quantity: 1 }], tracking: null });
  if (late) {
    await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
    await shop.staff("orders.cancel_parcel", { id, once: "lost", parcel: 1 });
    await shop.advance(day);
  }
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  if (issued) await shop.settle();
  const { payment } = await get();
  assert.isNotNull(payment);
  const refund = async (amount: number, keep: boolean) => {
    const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
    const request = { payment, left, seen, amount: pounds(amount), keep, once: String(amount) };
    await shop.staff("money.refund", request);
    await shop.staff("money.refund", request);
    await shop.settle();
  };
  await refund(500, false);
  expect((await get()).status).toBe("cancelled");
  return {
    refund,
    sales: () => shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
    bills: () => shop.staff("invoices.about", { source: "shop", sourceId: id }),
  };
}

it.each([true, false])(
  "keeps £15 on the late coat invoice and nothing on the unsent book, issued %s",
  async (issued) => {
    const { bills, sales, refund } = await partiallyCancelCash(true, issued);
    expect(await bills()).toMatchObject([
      { number: "INV-0001", gross: pounds(4000) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
      { number: "INV-0002", gross: pounds(2000) },
      { corrects: ["INV-0002"], gross: pounds(500) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
    ]);
    expect(await sales()).toMatchObject({ credited: pounds(4500), tax: pounds(250) });
    await refund(1500, true);
    expect((await bills()).at(-1)).toMatchObject({ corrects: ["INV-0002"], gross: pounds(1500) });
    expect(await sales()).toMatchObject({ credited: pounds(6000), tax: pounds(0) });
  },
);

it("leaves no VAT on the unsent coat when the shop keeps £15 for a zero-rated book", async () => {
  const { sales, refund } = await partiallyCancelCash(false, true);
  expect(await sales()).toMatchObject({
    invoiced: pounds(4000),
    credited: pounds(2500),
    tax: pounds(0),
  });
  await refund(1500, true);
  expect(await sales()).toMatchObject({ credited: pounds(4000), tax: pounds(0) });
});

async function sendFirstCoat(price: number) {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const coat = await addProduct(shop, { title: "Coat", sizes: { S: [price, 2] } });
  await buyer.add(coat.ids["S"] ?? "", 2);
  const { url } = await buyer.goToPay({ delivery: "post", payBy: "cash" });
  const link = url.split("/pakshi/order/")[1] ?? "";
  const order = await shop.call("shop.orders.get", { link }, { visitor: buyer.visitor });
  assert.isNotNull(order);
  const { id } = order;
  const [coatLine] = order.lines;
  assert.isDefined(coatLine);
  await shop.staff("orders.send", {
    id,
    items: [{ line: coatLine.id, quantity: 1 }],
    tracking: null,
  });
  return { shop, id };
}

it("keeps cash from both receipts when the first refund cancels the order and the second parcel arrives", async () => {
  const { shop, id } = await sendFirstCoat(2000);
  await shop.settle();
  await shop.staff("orders.send", { id, tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  const start = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    left: start.left,
    seen: start.seen,
    amount: pounds(500),
    keep: false,
    once: "cancel",
  });
  await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
  await shop.settle();
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  expect(left).toEqual(pounds(1500));
  await shop.staff("money.refund", {
    payment,
    left,
    seen,
    amount: pounds(1000),
    keep: true,
    once: "less",
  });
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001", gross: pounds(4000) },
    { corrects: ["INV-0001"], gross: pounds(2500) },
    { number: "INV-0002", gross: pounds(2000) },
    { corrects: ["INV-0001"], gross: pounds(1000) },
  ]);
});

it("splits a payment page refund across different buyers before either invoice has a number", async () => {
  const { shop, id } = await sendFirstCoat(1050);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.staff("orders.change_buyer", {
    id,
    revision: (await shop.staff("orders.get", { order: id })).revision,
    name: "Asha Varma",
    email: "asha@home.example",
    phone: null,
    address: {
      line1: "2 Mill Street",
      line2: "",
      city: "Leeds",
      postcode: "LS1 1AA",
      region: "",
      country: "GB",
    },
  });
  await shop.staff("orders.send", { id, tracking: null });
  await shop.staff("orders.report", { id, parcel: 2, state: "lost" });
  await shop.staff("orders.cancel_parcel", { id, parcel: 2, once: "lost" });
  await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
  const get = await shop.staff("orders.get", { order: id });
  const payment = get.funding?.payments.find((p) => p.amount.$money[0] === 1100)?.id;
  assert.isDefined(payment);
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  const refund = { payment, amount: left, left, seen, keep: true, once: "both" };
  await shop.staff("money.refund", refund);
  await shop.staff("money.refund", refund);
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001", buyer: "Asha Verma" },
    { corrects: ["INV-0001"], gross: pounds(1050) },
    { number: "INV-0002", buyer: "Asha Varma" },
    { corrects: ["INV-0002"], gross: pounds(1050), buyer: "Asha Varma" },
    { corrects: ["INV-0001"], gross: pounds(50), buyer: "Asha Verma" },
  ]);
});

async function refundAfterRefusal(price: number, concession: number, seller = true) {
  const shop = await cashShop(seller);
  const jumper = await addProduct(shop, { sizes: { S: [price, 2] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "", 2);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const [item] = (await get()).lines;
  assert.isDefined(item);
  const items = [{ line: item.id, quantity: 1 }];
  await shop.staff("orders.send", { id, items, tracking: null });
  await shop.staff("orders.send", { id, items, tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.staff("orders.report", { id, parcel: 2, state: "refused" });
  await shop.staff("orders.report", { id, parcel: 2, state: "back" });
  const things = [{ line: item.id, quantity: 1, restock: true }];
  await shop.staff("orders.inspect_return", {
    id,
    revision: (await get()).revision,
    from: "carrier",
    once: "refused",
    parcel: 2,
    things,
  });
  const { payment } = await get();
  assert.isNotNull(payment);
  const goodwill = { id, for: { kind: "goodwill", payment, amount: pounds(concession) } } as const;
  const { seen } = await shop.staff("orders.review_refund", goodwill, verified);
  await shop.staff("orders.approve_refund", { ...goodwill, seen, once: "goodwill" }, verified);
  await shop.staff("orders.inspect_return", {
    id,
    revision: (await get()).revision,
    from: "buyer",
    once: "returned",
    parcel: 1,
    things,
  });
  const input = { id, for: { kind: "return", inspection: "returned" } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  const approve = { ...input, seen: review.seen, once: "refund" };
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.settle();
  expect((await get()).funding).toMatchObject({
    paid: pounds(price),
    goingBack: pounds(price),
    due: pounds(0),
  });
  const documents = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  return { review, documents };
}

it("refunds the last penny of tax after a refused cash parcel and goodwill on the delivered one", async () => {
  const { review, documents } = await refundAfterRefusal(2000, 500);
  expect(review).toMatchObject({ amount: pounds(1500), tax: pounds(250) });
  expect(documents).toMatchObject([
    { kind: "invoice", gross: pounds(4000), net: pounds(3333) },
    { kind: "credit_note", gross: pounds(2000), net: pounds(1667) },
    { kind: "credit_note", gross: pounds(500), net: pounds(416) },
    { kind: "credit_note", gross: pounds(1500), net: pounds(1250) },
  ]);
});

it("credits £1.34 VAT on the last £8 when earlier credits took £1.99 of £3.33 VAT", async () => {
  const { review, documents } = await refundAfterRefusal(1000, 200);
  expect(review).toMatchObject({ amount: pounds(800), tax: pounds(134) });
  expect(documents).toMatchObject([
    { kind: "invoice", gross: pounds(2000), net: pounds(1667) },
    { kind: "credit_note", gross: pounds(1000), net: pounds(834) },
    { kind: "credit_note", gross: pounds(200), net: pounds(167) },
    { kind: "credit_note", gross: pounds(800), net: pounds(666) },
  ]);
});

it("refunds the collected cash less goodwill when the shop issues no invoices", async () => {
  const { review, documents } = await refundAfterRefusal(2000, 500, false);
  expect(review).toMatchObject({ amount: pounds(1500), tax: pounds(0), credits: [] });
  expect(documents).toEqual([]);
});

async function lateCash(
  kind: "same" | "different" | "cancelled" | "inspected" | "renamed",
  price = 2000,
) {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const coat = await addProduct(shop, { title: "Coat", sizes: { S: [price, 2] } });
  const variant = coat.ids["S"] ?? "";
  if (kind === "different") {
    const shirt = await addProduct(shop, { title: "Shirt", sizes: { S: [2000, 2] } });
    await buyer.add(shirt.ids["S"] ?? "");
  }
  await buyer.add(variant, kind === "same" || kind === "renamed" ? 2 : 1);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const { lines } = await get();
  const item = lines.find((one) => one.variant === variant);
  assert.isDefined(item);
  const line = item.id;
  const parcel = kind === "cancelled" || kind === "inspected" ? 1 : 2;
  if (parcel === 2) {
    const first = lines.find((one) => one.id !== line) ?? item;
    await shop.staff("orders.send", {
      id,
      items: [{ line: first.id, quantity: 1 }],
      tracking: null,
    });
    await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  }
  if (kind === "renamed") {
    const { address, revision } = await get();
    assert.isNotNull(address);
    await shop.staff("orders.change_buyer", {
      id,
      revision,
      name: "Asha Varma",
      email: "asha@home.example",
      phone: null,
      address: { ...placeIn(address), line1: "2 Mill Street" },
    });
  }
  await shop.staff("orders.send", { id, tracking: null });
  const things = [{ line, quantity: 1, restock: true }];
  if (kind === "inspected") {
    await shop.staff("orders.report", { id, parcel, state: "back" });
    await shop.staff("orders.inspect_return", {
      id,
      revision: (await get()).revision,
      from: "carrier",
      once: "carrier",
      parcel,
      things,
    });
  } else {
    await shop.staff("orders.report", { id, parcel, state: "lost" });
    if (kind === "cancelled") await shop.staff("orders.cancel", { id });
    else await shop.staff("orders.cancel_parcel", { id, parcel, once: "lost" });
  }
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel, state: "delivered" });
  await shop.staff("orders.arrival_seen", { id, parcel });
  const { funding } = await get();
  const payment = funding?.payments.at(-1)?.id;
  assert.isDefined(payment);
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const stock = async () => (await stockOf(shop, coat.id))(variant);
  const goodwill = { id, for: { kind: "goodwill", payment, amount: pounds(500) } } as const;
  const inspect = async (number = parcel) =>
    ({
      id,
      revision: (await get()).revision,
      from: "buyer",
      once: "return-" + number,
      parcel: number,
      things,
    }) as const;
  return { shop, id, get, line, parcel, payment, bills, stock, goodwill, inspect, buyer };
}

it.each(["issued", "queued"])(
  "credits the late receipt on a separate coat line while its invoice is %s",
  async (state) => {
    const { shop, id, payment, bills, goodwill } = await lateCash("different");
    if (state === "issued") await shop.settle();
    const review = await shop.staff("orders.review_refund", goodwill, verified);
    expect(review).toMatchObject({
      amount: pounds(500),
      tax: pounds(83),
      parts: [{ payment, amount: pounds(500) }],
    });
    const approval = { ...goodwill, seen: review.seen, once: "thanks" };
    await shop.staff("orders.approve_refund", approval, verified);
    await shop.staff("orders.approve_refund", approval, verified);
    await shop.settle();
    expect(await bills()).toMatchObject([
      { number: "INV-0001", gross: pounds(4000) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
      { number: "INV-0002", gross: pounds(2000) },
      { corrects: ["INV-0002"], gross: pounds(500), net: pounds(417) },
    ]);
    expect(await shop.staff("orders.refunds", { id })).toMatchObject([
      { parts: [{ payment, amount: pounds(500) }] },
    ]);
  },
);

it("keeps the first parcel refundable after goodwill and return of a second late parcel on the same line", async () => {
  const { shop, id, payment, bills, goodwill, inspect, get, stock } = await lateCash("same");
  await shop.settle();
  const { seen } = await shop.staff("orders.review_refund", goodwill, verified);
  await shop.staff("orders.approve_refund", { ...goodwill, seen, once: "late" }, verified);
  expect((await bills()).at(-1)).toMatchObject({ corrects: ["INV-0002"] });
  const first = (await get()).funding?.payments[0];
  assert.isDefined(first);
  for (const [parcel, receipt, amount] of [
    [2, payment, 1500],
    [1, first.id, 2000],
  ] as const) {
    const input = await inspect(parcel);
    await shop.staff("orders.inspect_return", input);
    await shop.staff("orders.inspect_return", input);
    const request = { id, for: { kind: "return", inspection: input.once } } as const;
    const review = await shop.staff("orders.review_refund", request, verified);
    expect(review.parts).toMatchObject([{ payment: receipt, amount: pounds(amount) }]);
    const approval = { ...request, seen: review.seen, once: "refund-" + parcel };
    await shop.staff("orders.approve_refund", approval, verified);
    await shop.staff("orders.approve_refund", approval, verified);
    await shop.settle();
  }
  expect((await bills()).slice(-2)).toMatchObject([
    { corrects: ["INV-0002"], gross: pounds(1500) },
    { corrects: ["INV-0001"], gross: pounds(2000) },
  ]);
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await brokenRules(shop)).toEqual({});
});

it("accepts a buyer return once after full cancellation and blocks a later reversal", async () => {
  const { shop, id, get, payment, bills, parcel, inspect, stock } = await lateCash("cancelled");
  const clerk = { staff: { ...mira, permissions: ["orders.read", "orders.edit"] as const } };
  expect(await shop.staff("orders.get", { order: id }, clerk)).toMatchObject({
    funding: null,
    payment: null,
    lines: [{ withBuyer: 1 }],
    parcels: [{ canReturnLate: true, latePaymentId: null }],
  });
  expect((await get()).parcels).toMatchObject([{ canReturnLate: true, latePaymentId: payment }]);
  const input = await inspect();
  await shop.staff("orders.inspect_return", input, clerk);
  await shop.staff("orders.inspect_return", input, clerk);
  expect(await get()).toMatchObject({
    lines: [{ withBuyer: 0, returned: 1 }],
    parcels: [{ canReturnLate: false, things: [{ returned: 1 }] }],
  });
  await expect(
    shop.staff("orders.inspect_return", { ...(await inspect()), once: "twice" }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("orders.report", { id, parcel, state: "lost" })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await stock()).toMatchObject({ stock: 2 });
  const request = { id, for: { kind: "return", inspection: input.once } } as const;
  await expect(shop.staff("orders.review_refund", request, clerk)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const review = await shop.staff("orders.review_refund", request, verified);
  expect(review.parts).toMatchObject([{ payment, amount: pounds(2000) }]);
  await shop.staff(
    "orders.approve_refund",
    { ...request, seen: review.seen, once: "full" },
    verified,
  );
  await shop.settle();
  expect((await bills()).at(-1)).toMatchObject({ corrects: ["INV-0002"], gross: pounds(2000) });
  expect(await get()).toMatchObject({ status: "cancelled", funding: { goingBack: pounds(2000) } });
  expect(await brokenRules(shop)).toEqual({});
});

it("never puts a carrier-inspected return back on sale twice after a late collection", async () => {
  const { shop, inspect, stock, get } = await lateCash("inspected");
  expect((await get()).parcels).toMatchObject([{ canReturnLate: false }]);
  await expect(shop.staff("orders.inspect_return", await inspect())).rejects.toMatchObject({
    code: "condition",
  });
  expect(await stock()).toMatchObject({ stock: 2 });
});

it("invalidates a cancelled order's late goodwill review when the courier retracts delivery", async () => {
  const { shop, id, parcel, goodwill, get, inspect, bills } = await lateCash("cancelled");
  const { seen } = await shop.staff("orders.review_refund", goodwill, verified);
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel, state: "lost" });
  expect((await get()).parcels).toMatchObject([{ canReturnLate: false, latePaymentId: null }]);
  await expect(
    shop.staff("orders.approve_refund", { ...goodwill, seen, once: "thanks" }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("orders.inspect_return", await inspect())).rejects.toMatchObject({
    code: "condition",
  });
  await shop.settle();
  expect(await shop.staff("orders.refunds", { id })).toEqual([]);
  expect((await bills()).at(-1)).toMatchObject({ corrects: ["INV-0002"], gross: pounds(2000) });
});

it("credits only the remaining late cash when Shop goodwill follows a payment page refund", async () => {
  const { shop, id, payment, goodwill, bills } = await lateCash("cancelled");
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    amount: pounds(1500),
    left,
    seen,
    keep: true,
    once: "direct",
  });
  const review = await shop.staff("orders.review_refund", goodwill, verified);
  expect(review).toMatchObject({ amount: pounds(500), creditAmount: pounds(500), tax: pounds(83) });
  const approval = { ...goodwill, seen: review.seen, once: "final" };
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.settle();
  expect(await bills()).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"], gross: pounds(2000) },
    { number: "INV-0002" },
    { corrects: ["INV-0002"], gross: pounds(1500) },
    { corrects: ["INV-0002"], gross: pounds(500) },
  ]);
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({ tax: pounds(0), credited: pounds(4000) });
});

it("keeps the first parcel's change separate from goodwill on a late second parcel", async () => {
  const { shop, id, payment, inspect, goodwill } = await lateCash("same", 1050);
  const { seen } = await shop.staff("orders.review_refund", goodwill, verified);
  await shop.staff("orders.approve_refund", { ...goodwill, seen, once: "gift" }, verified);
  const { id: inspection } = await shop.staff("orders.inspect_return", await inspect(2));
  const request = { id, for: { kind: "return", inspection } } as const;
  const review = await shop.staff("orders.review_refund", request, verified);
  expect(review.parts).toMatchObject([{ payment, amount: pounds(550) }]);
});

it("returns the first parcel's 50p collected with the second without crediting the late invoice twice", async () => {
  const { shop, id, get, payment, inspect, bills } = await lateCash("same", 1050);
  const first = (await get()).funding?.payments[0];
  assert.isDefined(first);
  for (const parcel of [1, 2]) {
    const { id: inspection } = await shop.staff("orders.inspect_return", await inspect(parcel));
    const request = { id, for: { kind: "return", inspection } } as const;
    const review = await shop.staff("orders.review_refund", request, verified);
    expect(review.parts).toMatchObject(
      parcel === 1
        ? [
            { payment: first.id, amount: pounds(1000) },
            { payment, amount: pounds(50) },
          ]
        : [{ payment, amount: pounds(1050) }],
    );
    await shop.staff(
      "orders.approve_refund",
      { ...request, seen: review.seen, once: "refund-" + parcel },
      verified,
    );
    await shop.settle();
  }
  expect((await bills()).slice(-2)).toMatchObject([
    { corrects: ["INV-0001"], gross: pounds(1050) },
    { corrects: ["INV-0002"], gross: pounds(1050) },
  ]);
});

it("credits the late item before the 50p carried over from the first parcel", async () => {
  const { shop, payment, id, bills, get, goodwill, inspect } = await lateCash("same", 1050);
  expect((await get()).funding?.payments).toMatchObject([
    { amount: pounds(1000) },
    { id: payment, amount: pounds(1100) },
  ]);
  const input = { id, for: { ...goodwill.for, amount: pounds(1100) } };
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    amount: pounds(1100),
    creditAmount: pounds(1100),
    tax: pounds(183),
  });
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "rounded" },
    verified,
  );
  await shop.settle();
  expect(await bills()).toMatchObject([
    { number: "INV-0001", gross: pounds(2100) },
    { corrects: ["INV-0001"], gross: pounds(1050) },
    { number: "INV-0002", gross: pounds(1050) },
    {
      corrects: expect.arrayContaining(["INV-0001", "INV-0002"]),
      gross: pounds(1100),
      net: pounds(917),
    },
  ]);
  const inspection = await shop.staff("orders.inspect_return", await inspect(1));
  const first = { id, for: { kind: "return", inspection: inspection.id } } as const;
  const back = await shop.staff("orders.review_refund", first, verified);
  expect(back).toMatchObject({ amount: pounds(1000), tax: pounds(167) });
  await shop.staff("orders.approve_refund", { ...first, seen: back.seen, once: "first" }, verified);
  await shop.settle();
  expect((await bills()).at(-1)).toMatchObject({ corrects: ["INV-0001"], gross: pounds(1000) });
});

async function cancelAfterResend(
  replacement: "pending" | "delivered" | "lost" | "inspected" | "again",
  arrived = 1,
) {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const coat = await addProduct(shop, { title: "Coat", sizes: { S: [2000, 3] } });
  const variant = coat.ids["S"] ?? "";
  await buyer.add(variant);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const [item] = (await get()).lines;
  assert.isDefined(item);
  await shop.staff("orders.send", { id, tracking: "RM1" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  if (replacement !== "pending") {
    await shop.staff("orders.send", { id, tracking: "RM2" });
    if (replacement === "inspected") {
      await shop.staff("orders.report", { id, parcel: 2, state: "back" });
      await shop.staff("orders.inspect_return", {
        id,
        from: "carrier",
        parcel: 2,
        revision: (await get()).revision,
        once: "returned",
        things: [{ line: item.id, quantity: 1, restock: true }],
      });
    } else {
      await shop.staff("orders.report", {
        id,
        parcel: 2,
        state: replacement === "again" ? "lost" : replacement,
      });
      if (replacement === "again") await shop.staff("orders.send_again", { id, parcel: 2 });
    }
  }
  if (replacement !== "inspected") await shop.staff("orders.cancel", { id });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: arrived, state: "delivered" });
  await shop.staff("orders.arrival_seen", { id, parcel: arrived });
  const inspect = {
    id,
    revision: (await get()).revision,
    from: "buyer",
    once: "received",
    parcel: arrived,
    things: [{ line: item.id, quantity: 1, restock: true }],
  } as const;
  const stock = async () => (await stockOf(shop, coat.id))(variant);
  return { shop, id, get, inspect, stock };
}

it.each([
  ["pending", 2],
  ["lost", 1],
  ["inspected", 2],
  ["again", 1],
] as const)(
  "accepts the late original once when the replacement is %s",
  async (outcome, available) => {
    const { shop, id, get, inspect, stock } = await cancelAfterResend(outcome);
    expect(await stock()).toMatchObject({ stock: available });
    expect(await get()).toMatchObject({
      status: "cancelled",
      lines: [{ withBuyer: 1, cancelled: 0 }],
    });
    expect((await get()).parcels[0]).toMatchObject({ decided: "again", canReturnLate: true });
    await shop.staff("orders.inspect_return", inspect);
    await shop.staff("orders.inspect_return", inspect);
    expect(await stock()).toMatchObject({ stock: available + 1 });
    expect(await get()).toMatchObject({
      lines: [{ withBuyer: 0, returned: 1 }],
    });
    expect((await get()).parcels[0]?.canReturnLate).toBe(false);
    const input = { id, for: { kind: "return", inspection: inspect.once } } as const;
    const { seen } = await shop.staff("orders.review_refund", input, verified);
    await shop.staff("orders.approve_refund", { ...input, seen, once: "money" }, verified);
    await shop.settle();
    expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
      { number: "INV-0001" },
      { corrects: ["INV-0001"] },
      { number: "INV-0002" },
      { corrects: ["INV-0002"], gross: pounds(2000) },
    ]);
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("does not count the late original twice after the replacement also left", async () => {
  const { shop, get, inspect, stock } = await cancelAfterResend("delivered");
  expect(await get()).toMatchObject({
    lines: [{ withBuyer: 1, cancelled: 0 }],
    parcels: [{ decided: "again", canReturnLate: false }, { state: "delivered" }],
  });
  await expect(shop.staff("orders.inspect_return", inspect)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await brokenRules(shop)).toEqual({});
});

it.each(["issued", "pending", "issued after review"])(
  "splits a rounded refund between different buyers when the late invoice is %s",
  async (state) => {
    const { shop, id, bills, goodwill, get, buyer } = await lateCash("renamed", 1050);
    if (state === "issued") await shop.settle();
    const input = { id, for: { ...goodwill.for, amount: pounds(1100) } };
    const review = await shop.staff("orders.review_refund", input, verified);
    const late = { amount: pounds(1050), tax: pounds(175) };
    const original = { amount: pounds(50), tax: pounds(8) };
    const queued = [
      { number: null, ...late },
      { number: null, ...original },
    ];
    const issued = [
      { number: "CN-0002", ...late },
      { number: "CN-0003", ...original },
    ];
    expect(review.credits).toEqual(queued);
    const approve = { ...input, seen: review.seen, once: "rounded" };
    if (state === "issued after review") await shop.settle();
    await shop.staff("orders.approve_refund", approve, verified);
    await shop.staff("orders.approve_refund", approve, verified);
    expect(await shop.staff("orders.refunds", { id })).toMatchObject([
      { credits: state === "pending" ? queued : issued },
    ]);
    await shop.settle();
    await shop.staff("orders.approve_refund", approve, verified);
    expect(await bills()).toMatchObject([
      { number: "INV-0001", buyer: "Asha Verma" },
      { corrects: ["INV-0001"], gross: pounds(1050) },
      { number: "INV-0002", buyer: "Asha Varma" },
      { corrects: ["INV-0002"], gross: pounds(1050), buyer: "Asha Varma" },
      { corrects: ["INV-0001"], gross: pounds(50), buyer: "Asha Verma" },
    ]);
    expect(await shop.staff("orders.refunds", { id })).toMatchObject([
      { amount: pounds(1100), tax: pounds(183), credits: issued },
    ]);
    const { personId } = await get();
    assert.isNotNull(personId);
    expect((await shop.staff("orders.history", { person: personId })).orders).toMatchObject([
      { id, refunds: [{ credits: issued }] },
    ]);
    expect((await buyer.order(id))?.documents).toMatchObject([
      { number: "INV-0001", credit: null },
      { number: "CN-0001", credit: null },
      { number: "INV-0002", credit: null },
      { number: "CN-0002", credit: late },
      { number: "CN-0003", credit: original },
    ]);
  },
);

it("invoices a lost coat that arrives after its resend was removed from an open order", async () => {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const coat = await addProduct(shop, { title: "Coat", sizes: { S: [2000, 2] } });
  const shirt = await addProduct(shop, { title: "Shirt", sizes: { S: [2000, 2] } });
  const variant = coat.ids["S"] ?? "";
  await buyer.add(variant);
  await buyer.add(shirt.ids["S"] ?? "");
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const item = (await get()).lines.find((line) => line.variant === variant);
  assert.isDefined(item);
  const items = [{ line: item.id, quantity: 1 }];
  const things = [{ line: item.id, quantity: 1, restock: true }];
  await shop.staff("orders.send", { id, items, tracking: "coat" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.staff("orders.take_back", { id, from: "shelf", once: "omit", things });
  await shop.advance(day);
  const delivered = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", delivered);
  await shop.staff("orders.report", delivered);
  await shop.settle();
  expect(await bills()).toMatchObject([
    { number: "INV-0001", gross: pounds(4000) },
    { corrects: ["INV-0001"], gross: pounds(2000) },
    { number: "INV-0002", gross: pounds(2000), net: pounds(1667) },
  ]);
  const { revision, parcels, lines } = await get();
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(2000),
    receipts: [{ parcel: 1, amount: pounds(2000) }],
  });
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ collect: "£20.00" }]);
  expect(parcels).toMatchObject([{ decided: "again", canReturnLate: true }]);
  expect(lines.find((one) => one.id === item.id)).toMatchObject({ cancelled: 0, withBuyer: 1 });
  const inspect = { id, revision, parcel: 1, from: "buyer", once: "coat", things } as const;
  await shop.staff("orders.inspect_return", inspect);
  await shop.staff("orders.inspect_return", inspect);
  expect((await stockOf(shop, coat.id))(variant)).toMatchObject({ stock: 2 });
  const request = { id, for: { kind: "return", inspection: "coat" } } as const;
  const { seen, parts } = await shop.staff("orders.review_refund", request, verified);
  expect(parts).toMatchObject([{ payment: parcels[0]?.latePaymentId, amount: pounds(2000) }]);
  const approval = { ...request, seen, once: "coat-refund" };
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.settle();
  expect((await bills()).slice(3)).toMatchObject([{ corrects: ["INV-0002"], gross: pounds(2000) }]);
  expect((await get()).lines.find((one) => one.id !== item.id)).toMatchObject({ toSend: 1 });
});

it.each([1, 2])(
  "keeps the inspected unit on parcel %i even if the other lost parcel later arrives",
  async (first) => {
    const { shop, id, get, inspect, stock } = await cancelAfterResend("lost", first);
    await shop.staff("orders.inspect_return", inspect);
    const other = first === 1 ? 2 : 1;
    await shop.staff("orders.report", { id, parcel: other, state: "delivered" });
    const { revision, lines, parcels } = await get();
    expect(lines).toMatchObject([{ withBuyer: 0, cancelled: 0, returned: 1 }]);
    expect(parcels.map((parcel) => parcel.canReturnLate)).toEqual([false, false]);
    await expect(
      shop.staff("orders.inspect_return", { ...inspect, revision, parcel: other, once: "again" }),
    ).rejects.toMatchObject({ code: "condition" });
    expect(await stock()).toMatchObject({ stock: 2 });
  },
);

it("follows the replacement's cash after the courier retracts delivery of the original", async () => {
  const { shop, id, get, inspect, stock } = await cancelAfterResend("lost");
  const first = (await get()).parcels[0]?.latePaymentId;
  assert.isOk(first);
  await shop.advance(day);
  const correction = { id, parcel: 1, state: "lost", at: shop.now() } as const;
  await shop.staff("orders.report", correction);
  await shop.staff("orders.report", correction);
  expect(await get()).toMatchObject({ lines: [{ cancelled: 1, withBuyer: 0 }], paid: pounds(0) });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
  const { revision, parcels } = await get();
  const replacement = parcels[1]?.latePaymentId;
  assert.isOk(replacement);
  expect(replacement).not.toBe(first);
  expect(parcels).toMatchObject([
    { canReturnLate: false, latePaymentId: null },
    { canReturnLate: true },
  ]);
  await expect(shop.staff("orders.inspect_return", { ...inspect, revision })).rejects.toMatchObject(
    { code: "condition" },
  );
  const input = { ...inspect, revision, parcel: 2 };
  await shop.staff("orders.inspect_return", input);
  const request = { id, for: { kind: "return", inspection: input.once } } as const;
  const { seen, parts } = await shop.staff("orders.review_refund", request, verified);
  expect(parts).toMatchObject([{ payment: replacement, amount: pounds(2000) }]);
  await shop.staff("orders.approve_refund", { ...request, seen, once: "replacement" }, verified);
  await shop.settle();
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"] },
    { number: "INV-0002" },
    { corrects: ["INV-0002"] },
    { number: "INV-0003" },
    { corrects: ["INV-0003"] },
  ]);
});

it("does not invoice twice when the original arrives before its reserved replacement leaves", async () => {
  const shop = await cashShop();
  const buyer = browserOf(shop, "asha");
  const coat = await addProduct(shop, { sizes: { S: [2000, 3] } });
  const variant = coat.ids["S"] ?? "";
  await buyer.add(variant, 2);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const [item] = (await get()).lines;
  assert.isDefined(item);
  await shop.staff("orders.send", { id, items: [{ line: item.id, quantity: 1 }], tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.staff("orders.take_back", {
    id,
    once: "other",
    from: "shelf",
    things: [{ line: item.id, quantity: 1, restock: true }],
  });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.settle();
  expect(await get()).toMatchObject({
    paid: pounds(2000),
    due: pounds(0),
    lines: [{ cancelled: 1, withBuyer: 1, toSend: 0 }],
    parcels: [{ state: "delivered", decided: null, latePaymentId: null, canReturnLate: false }],
  });
  expect((await stockOf(shop, coat.id))(variant)).toMatchObject({ stock: 2 });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001", gross: pounds(4000) },
    { corrects: ["INV-0001"], gross: pounds(2000) },
  ]);
  expect(await brokenRules(shop)).toEqual({});
});

async function replacementInFlight(includeBook: boolean) {
  const { shop, id, get, buyer } = await bookAndCoat();
  const coat = (await get()).lines.find((line) => line.title === "Coat");
  assert.isDefined(coat);
  const items = [{ line: coat.id, quantity: 1 }];
  const things = [{ line: coat.id, quantity: 1, restock: true }];
  const stock = async () => (await stockOf(shop, coat.product))(coat.variant);
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  await shop.staff("orders.send", { id, items, tracking: "RM1" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  const replacement = includeBook
    ? (await get()).lines.map(({ id: line }) => ({ line, quantity: 1 }))
    : items;
  const { parcel } = await shop.staff("orders.send", { id, items: replacement, tracking: "RM2" });
  return { shop, id, get, buyer, stock, bills, things, replacement, parcel };
}

async function paidOriginal(includeBook = true) {
  const order = await replacementInFlight(includeBook);
  const { shop, id, get } = order;
  await shop.advance(day);
  const delivery = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", delivery);
  await shop.staff("orders.report", delivery);
  const payment = (await get()).payment;
  assert.isNotNull(payment);
  return { ...order, payment };
}

async function originalBeforeReturn(includeBook = false) {
  const order = await paidOriginal(includeBook);
  const { shop, id, get, replacement } = order;
  await shop.staff("orders.report", { id, parcel: 2, state: "back" });
  const received = {
    id,
    revision: (await get()).revision,
    once: "replacement",
    parcel: 2,
    from: "carrier",
    things: replacement.map((item) => ({ ...item, restock: true })),
  } as const;
  await shop.staff("orders.inspect_return", received);
  await shop.staff("orders.inspect_return", received);
  await shop.settle();
  return order;
}

it("restocks the failed replacement without cancelling a coat paid for on the original parcel", async () => {
  const { shop, id, get, buyer, stock, bills, payment, things } = await originalBeforeReturn();
  expect(await get()).toMatchObject({
    paid: pounds(2000),
    due: pounds(2000),
    paidAt: null,
    lines: [
      { title: "Book", toSend: 1 },
      { title: "Coat", withBuyer: 1, cancelled: 0, toSend: 0 },
    ],
    parcels: [
      { state: "delivered", latePaymentId: null },
      { state: "back", decided: "cancelled" },
    ],
  });
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(2000),
    receipts: [{ parcel: 1, amount: pounds(2000) }],
  });
  expect(shop.heard.filter((event) => event.name === "order.paid")).toEqual([]);
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await bills()).toMatchObject([
    { number: "INV-0001", gross: pounds(4000), net: pounds(3667) },
  ]);
  const inspection = {
    id,
    revision: (await get()).revision,
    once: "original",
    parcel: 1,
    from: "buyer",
    things,
  } as const;
  await shop.staff("orders.inspect_return", inspection);
  await shop.staff("orders.inspect_return", inspection);
  const input = { id, for: { kind: "return", inspection: inspection.once } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    amount: pounds(2000),
    tax: pounds(333),
    parts: [{ payment, amount: pounds(2000) }],
  });
  const approve = { ...input, seen: review.seen, once: "coat" };
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.settle();
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await bills()).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"], gross: pounds(2000) },
  ]);
  expect(await brokenRules(shop)).toEqual({});
});

it.each([false, true])(
  "credits each sold unit against its own invoice on separate returns, different items %s",
  async (different) => {
    const { shop, id, get, bills } = await mixedResend(different);
    const { lines, payment } = await get();
    const coat = lines.find((item) => item.title === "Coat");
    const other = different ? lines.find((item) => item.title === "Shirt") : coat;
    assert.isDefined(coat);
    assert.isDefined(other);
    assert.isNotNull(payment);
    for (const [line, once, tax] of [
      [coat, "first", different ? 333 : 334],
      [other, "second", 333],
    ] as const) {
      const received = {
        id,
        revision: (await get()).revision,
        once,
        from: "buyer",
        parcel: 1,
        things: [{ line: line.id, quantity: 1, restock: true }],
      } as const;
      await shop.staff("orders.inspect_return", received);
      const input = { id, for: { kind: "return", inspection: once } } as const;
      const review = await shop.staff("orders.review_refund", input, verified);
      expect(review).toMatchObject({
        amount: pounds(2000),
        tax: pounds(tax),
        parts: [{ payment, amount: pounds(2000) }],
      });
      const approval = { ...input, seen: review.seen, once: "refund-" + once };
      await shop.staff("orders.approve_refund", approval, verified);
      await shop.staff("orders.approve_refund", approval, verified);
      await shop.settle();
    }
    const notes = (await bills()).slice(3);
    expect(notes).toMatchObject([
      { corrects: ["INV-0002"], gross: pounds(2000) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
    ]);
    for (const note of notes) {
      const { document } = await shop.staff("invoices.get", { id: note.id });
      expect(document.lines).toMatchObject([{ quantity: 1 }]);
    }
    expect((await get()).funding).toMatchObject({ due: pounds(2000), goingBack: pounds(4000) });
  },
);

it("corrects and reaccepts the original cash without reopening the replacement inspection", async () => {
  const { shop, id, get, buyer, stock, bills, payment } = await originalBeforeReturn();
  const { returns } = await get();
  const report = async (state: "lost" | "delivered") => {
    await shop.advance(day);
    const scan = { id, parcel: 1, state, at: shop.now() };
    await shop.staff("orders.report", scan);
    await shop.staff("orders.report", scan);
    await shop.settle();
  };
  await report("lost");
  expect(await get()).toMatchObject({
    paid: pounds(0),
    paidAt: null,
    due: pounds(4000),
    returns,
    lines: [
      { title: "Book", toSend: 1 },
      { title: "Coat", withBuyer: 0, stranded: 1 },
    ],
  });
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await brokenRules(shop)).toEqual({});
  await report("delivered");
  expect((await get()).payment).not.toBe(payment);
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(2000),
    receipts: [{ parcel: 1, amount: pounds(2000) }],
  });
  expect((await get()).returns).toEqual(returns);
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await bills()).toMatchObject([{ number: "INV-0001", gross: pounds(4000) }]);
  expect(await brokenRules(shop)).toEqual({});
});

it.each([false, true])(
  "accounts for a removed unit and a failed replacement on one receipt, different items %s",
  async (different) => {
    const { shop, id, get, bills, stock, items, buyer } = await mixedResend(different, true);
    const { payment, parcels, paidAt } = await get();
    assert.isNotNull(payment);
    expect(paidAt).toBeNull();
    await shop.staff("orders.report", { id, parcel: 2, state: "back" });
    const [replacement] = parcels[1]?.things ?? [];
    assert.isDefined(replacement);
    const received = {
      id,
      from: "carrier",
      parcel: 2,
      revision: (await get()).revision,
      once: "replacement",
      things: [{ line: replacement.line, quantity: 1, restock: true }],
    } as const;
    await shop.staff("orders.inspect_return", received);
    await shop.staff("orders.inspect_return", received);
    await shop.settle();
    expect(shop.heard.filter((event) => event.name === "order.paid")).toEqual([]);
    expect(await buyer.order(id)).toMatchObject({
      due: pounds(2000),
      receipts: [{ amount: pounds(4000), parcel: 1 }],
    });
    expect(await stock()).toMatchObject({ stock: different ? 3 : 2, toSend: 0 });
    expect(await bills()).toMatchObject([
      { number: "INV-0001", gross: pounds(6000) },
      { corrects: ["INV-0001"], gross: pounds(2000) },
      { number: "INV-0002", gross: pounds(2000) },
    ]);
    const { revision } = await get();
    await shop.staff("orders.inspect_return", {
      id,
      from: "buyer",
      parcel: 1,
      revision,
      once: "original",
      things: items.map((one) => ({ ...one, restock: true })),
    });
    const input = { id, for: { kind: "return", inspection: "original" } } as const;
    const { parts, seen } = await shop.staff("orders.review_refund", input, verified);
    expect(parts).toMatchObject([{ payment, amount: pounds(4000) }]);
    await shop.staff("orders.approve_refund", { ...input, seen, once: "both" }, verified);
    await shop.settle();
    expect(await stock()).toMatchObject({ stock: 4 });
    expect(
      await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
    ).toMatchObject({ invoiced: pounds(8000), credited: pounds(6000), tax: pounds(0) });
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("credits only the unsold book when it comes back in the replacement coat parcel", async () => {
  const { shop, id, get, bills, stock } = await originalBeforeReturn(true);
  expect(await get()).toMatchObject({
    paid: pounds(2000),
    due: pounds(0),
    lines: [
      { title: "Book", cancelled: 1, withBuyer: 0 },
      { title: "Coat", cancelled: 0, withBuyer: 1 },
    ],
  });
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await bills()).toMatchObject([
    { number: "INV-0001", gross: pounds(4000) },
    { corrects: ["INV-0001"], gross: pounds(2000), net: pounds(2000) },
  ]);
  expect(
    await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
  ).toMatchObject({ tax: pounds(333), retained: pounds(2000) });
  expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it.each(["send_again", "replace"])(
  "reserves only the unpaid book after the paid coat comes back in a replacement, via %s",
  async (action) => {
    const { shop, id, get, buyer, stock, bills, things } = await paidOriginal();
    await shop.staff("orders.report", { id, parcel: 2, state: "back", unfit: [] });
    const packer = { staff: { ...mira, permissions: ["orders.fulfil"] as const } };
    if (action === "replace") {
      const replace = {
        id,
        parcel: 2,
        reason: "address",
        once: "resend",
        street: "3 Park Street",
        revision: (await get()).revision,
      } as const;
      await shop.staff("orders.replace", replace);
      await shop.staff("orders.replace", replace);
    } else {
      await shop.staff("orders.send_again", { id, parcel: 2 }, packer);
    }
    await expect(shop.staff("orders.send_again", { id, parcel: 2 }, packer)).rejects.toMatchObject({
      code: "condition",
    });
    expect(await get()).toMatchObject({
      due: pounds(2000),
      paid: pounds(2000),
      lines: [
        { title: "Book", toSend: 1 },
        { title: "Coat", toSend: 0, withBuyer: 1, cancelled: 0 },
      ],
      parcels: [
        { state: "delivered", decided: null },
        { state: "back", decided: "again" },
      ],
    });
    expect(await stock()).toMatchObject({ stock: 1, toSend: 0 });
    expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([
      { collect: "£20.00", things: [{ title: "Book" }] },
    ]);
    await expect(
      shop.staff("orders.take_back", { id, from: "shelf", once: "coat", things }),
    ).rejects.toMatchObject({ code: "condition" });
    await shop.staff("orders.send", { id, tracking: "RM3" });
    await shop.staff("orders.report", { id, parcel: 3, state: "delivered" });
    await shop.settle();
    expect(await buyer.order(id)).toMatchObject({
      receipts: [
        { parcel: 1, amount: pounds(2000) },
        { parcel: 3, amount: pounds(2000) },
      ],
    });
    expect(await bills()).toMatchObject([{ number: "INV-0001", gross: pounds(4000) }]);
    expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("keeps the paid original returnable when staff cancel with the replacement back", async () => {
  const { shop, id, get, stock, bills, things } = await paidOriginal();
  await shop.staff("orders.report", { id, parcel: 2, state: "back", unfit: [] });
  await shop.staff("orders.cancel", { id });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await get()).toMatchObject({
    status: "cancelled",
    lines: [{ cancelled: 1 }, { cancelled: 0, withBuyer: 1 }],
    funding: { goingBack: pounds(2000) },
  });
  expect(await stock()).toMatchObject({ stock: 1 });
  const input = {
    id,
    from: "buyer",
    parcel: 1,
    revision: (await get()).revision,
    once: "received",
    things,
  } as const;
  await shop.staff("orders.inspect_return", input);
  await shop.staff("orders.inspect_return", input);
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await bills()).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"], gross: pounds(4000) },
  ]);
  expect(await brokenRules(shop)).toEqual({});
});

async function splitReplacement() {
  const { shop, buyer, coat } = await stockedShop(4);
  const variant = coat.ids["S"] ?? "";
  await buyer.add(variant, 2);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const [item] = (await get()).lines;
  assert.isDefined(item);
  const items = [{ line: item.id, quantity: 1 }];
  const things = [{ line: item.id, quantity: 1, restock: true }];
  await shop.staff("orders.send", { id, tracking: "RM1" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.staff("orders.send", { id, items, tracking: "RM2" });
  await shop.staff("orders.send", { id, items, tracking: "RM3" });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  const close = async (parcel: number) => {
    await shop.staff("orders.report", { id, parcel, state: "back", unfit: [] });
    const input = {
      id,
      from: "carrier",
      parcel,
      things,
      once: "return-" + parcel,
      revision: (await get()).revision,
    } as const;
    await shop.staff("orders.inspect_return", input);
    await shop.staff("orders.inspect_return", input);
    await shop.settle();
  };
  await close(2);
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const stock = async () => (await stockOf(shop, coat.id))(variant);
  return { shop, id, get, things, close, bills, stock };
}

it("credits neither unit when the two replacement parcels come back separately", async () => {
  const { shop, id, get, close, bills, stock } = await splitReplacement();
  expect(await bills()).toHaveLength(1);
  expect(await get()).toMatchObject({ lines: [{ cancelled: 0, withBuyer: 2, toSend: 0 }] });
  expect(await brokenRules(shop)).toEqual({});
  await close(3);
  expect(await get()).toMatchObject({
    lines: [{ cancelled: 0, withBuyer: 2, toSend: 0 }],
    parcels: [{ state: "delivered" }, { state: "back" }, { state: "back" }],
  });
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await bills()).toHaveLength(1);
  expect(await shop.staff("orders.refunds", { id })).toEqual([]);
  expect(await brokenRules(shop)).toEqual({});
});

it("allows only the original unit that a failed split replacement freed", async () => {
  const { shop, id, get, things, bills, stock } = await splitReplacement();
  await shop.staff("orders.report", { id, parcel: 3, state: "delivered" });
  const clerk = { staff: { ...mira, permissions: ["orders.read", "orders.edit"] as const } };
  const { revision, parcels } = await shop.staff("orders.get", { order: id }, clerk);
  expect(parcels[0]).toMatchObject({
    canReturnLate: true,
    latePaymentId: null,
    things: [{ quantity: 2, returned: 0, returnable: 1 }],
  });
  const input = { id, parcel: 1, from: "buyer", revision, once: "coat", things } as const;
  await expect(
    shop.staff("orders.inspect_return", { ...input, things: [...things, ...things] }, clerk),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.inspect_return", input, clerk);
  await shop.staff("orders.inspect_return", input, clerk);
  expect((await get()).parcels[0]).toMatchObject({
    canReturnLate: false,
    things: [{ quantity: 2, returned: 1, returnable: 0 }],
  });
  await expect(shop.staff("orders.report", { id, parcel: 1, state: "lost" })).rejects.toMatchObject(
    {
      code: "condition",
    },
  );
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await bills()).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it("reserves only the released unit again when the courier corrects a partial delivery", async () => {
  const { shop, id, get, close, stock, bills } = await splitReplacement();
  await shop.advance(day);
  const correction = { id, parcel: 1, state: "lost", at: shop.now() } as const;
  await shop.staff("orders.report", correction);
  await shop.staff("orders.report", correction);
  expect(await get()).toMatchObject({
    lines: [{ toSend: 1, withBuyer: 1 }],
    parcels: [{ canReturnLate: false, things: [{ quantity: 2, returnable: 0 }] }, {}, {}],
  });
  expect(await stock()).toMatchObject({ stock: 0, toSend: 1 });
  expect(await brokenRules(shop)).toEqual({});
  await shop.advance(day);
  const arrived = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", arrived);
  await shop.staff("orders.report", arrived);
  expect(await get()).toMatchObject({
    lines: [{ toSend: 0, withBuyer: 2 }],
    parcels: [{ canReturnLate: true, things: [{ quantity: 2, returnable: 1 }] }, {}, {}],
  });
  expect(await stock()).toMatchObject({ stock: 1, toSend: 0 });
  await close(3);
  expect(await stock()).toMatchObject({ stock: 2 });
  expect(await bills()).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it("keeps the original coat sold through another lost book shipment", async () => {
  const { shop, id, get, stock, bills, things } = await paidOriginal();
  for (const parcel of [2, 3]) {
    if (parcel === 2) {
      const unfit = things.map(({ line, quantity }) => ({ line, quantity }));
      await shop.staff("orders.report", { id, parcel, state: "back", unfit });
    } else await shop.staff("orders.report", { id, parcel, state: "lost" });
    await shop.staff("orders.send_again", { id, parcel });
    expect(await get()).toMatchObject({
      due: pounds(2000),
      lines: [
        { title: "Book", toSend: 1 },
        { title: "Coat", toSend: 0, withBuyer: 1 },
      ],
    });
    expect(await stock()).toMatchObject({ stock: 0, toSend: 0 });
    await shop.staff("orders.send", { id, tracking: "RM" + (parcel + 1) });
  }
  await shop.staff("orders.report", { id, parcel: 4, state: "delivered" });
  await shop.settle();
  expect(await bills()).toMatchObject([{ number: "INV-0001", gross: pounds(4000) }]);
  expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it.each(["before", "after"])(
  "charges for the book alone when the coat arrives %s staff undo the replacement dispatch",
  async (when) => {
    const { shop, id, get, stock, bills, parcel, things } = await replacementInFlight(true);
    const arrive = () => shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
    await shop.advance(day);
    if (when === "before") await arrive();
    const undo = { id, parcel, from: "sent" } as const;
    await shop.staff("orders.step_back", undo);
    if (when === "after") await arrive();
    await expect(shop.staff("orders.step_back", undo)).rejects.toMatchObject({ code: "condition" });
    expect(await get()).toMatchObject({
      due: pounds(2000),
      lines: [
        { title: "Book", toSend: 1 },
        { title: "Coat", withBuyer: 1, toSend: 0 },
      ],
      parcels: [
        { state: "delivered", things: [{ returnable: 1 }] },
        { state: "packed", things: [] },
      ],
    });
    expect(await stock()).toMatchObject({ stock: 1, toSend: 0 });
    await expect(
      shop.staff("orders.take_back", { id, from: "shelf", once: "coat", things }),
    ).rejects.toMatchObject({ code: "condition" });
    expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([
      { collect: "£20.00", things: [{ title: "Book" }] },
    ]);
    await shop.staff("orders.send", { id, tracking: "RM3" });
    await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
    await shop.settle();
    expect(await bills()).toMatchObject([{ number: "INV-0001", gross: pounds(4000) }]);
    expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("fulfils both coats when staff undo the last split replacement dispatch", async () => {
  const { shop, id, get, bills, stock } = await splitReplacement();
  const parcel = (await get()).parcels[2];
  assert.isDefined(parcel);
  await shop.staff("orders.step_back", { id, parcel: parcel.id, from: "sent" });
  await shop.settle();
  const order = await get();
  expect(order).toMatchObject({
    due: pounds(0),
    paid: pounds(4000),
    lines: [{ toSend: 0, withBuyer: 2 }],
  });
  expect(order.parcels[0]).toMatchObject({ state: "delivered", things: [{ returnable: 2 }] });
  expect(await stock()).toMatchObject({ stock: 2, toSend: 0 });
  expect(await bills()).toHaveLength(1);
  expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

async function competingOriginals(quantity: number) {
  const { shop, buyer, coat } = await stockedShop(quantity * 3);
  const variant = coat.ids["S"] ?? "";
  await buyer.add(variant, quantity);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  for (const parcel of [1, 2]) {
    await shop.staff("orders.send", { id, tracking: "RM" + parcel });
    await shop.staff("orders.report", { id, parcel, state: "lost" });
    await shop.staff("orders.send_again", { id, parcel });
  }
  const stock = async () => (await stockOf(shop, coat.id))(variant);
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  return { shop, id, get, stock, bills };
}

it.each([1, 2])(
  "uses the other paid delivery if the courier retracts parcel %i after a split dispatch undo",
  async (first) => {
    const { shop, id, get, stock, bills } = await competingOriginals(2);
    const [item] = (await get()).lines;
    assert.isDefined(item);
    const items = [{ line: item.id, quantity: 1 }];
    const third = await shop.staff("orders.send", { id, items, tracking: "RM3" });
    const fourth = await shop.staff("orders.send", { id, items, tracking: "RM4" });
    await shop.advance(day);
    const other = first === 1 ? 2 : 1;
    for (const parcel of [first, other])
      await shop.staff("orders.report", { id, parcel, state: "delivered" });
    await shop.staff("orders.step_back", { id, parcel: third.parcel, from: "sent" });
    const returnable = async (number: number) =>
      (await get()).parcels.find((p) => p.number === number)?.things[0]?.returnable;
    expect(await returnable(first)).toBe(1);
    expect(await returnable(other)).toBe(0);
    await shop.advance(day);
    await shop.staff("orders.report", { id, parcel: first, state: "lost" });
    expect(await get()).toMatchObject({
      paid: pounds(4000),
      due: pounds(2000),
      lines: [{ withBuyer: 2, toSend: 0 }],
    });
    expect(await returnable(first)).toBe(0);
    expect(await returnable(other)).toBe(1);
    await shop.staff("orders.step_back", { id, parcel: fourth.parcel, from: "sent" });
    await shop.settle();
    expect(await returnable(other)).toBe(2);
    expect(await get()).toMatchObject({ due: pounds(0), paid: pounds(4000) });
    expect(await stock()).toMatchObject({ stock: 2, toSend: 0 });
    expect(await bills()).toHaveLength(1);
    expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
    expect(await brokenRules(shop)).toEqual({});
  },
);

it("keeps the later paid coat when the first delivery is corrected after undoing dispatch", async () => {
  const { shop, id, get, stock, bills } = await competingOriginals(1);
  const { parcel } = await shop.staff("orders.send", { id, tracking: "RM3" });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  expect((await get()).parcels[0]).toMatchObject({ things: [{ returnable: 1 }] });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.settle();
  expect(await get()).toMatchObject({
    due: pounds(0),
    paid: pounds(2000),
    lines: [{ toSend: 0, withBuyer: 1 }],
    parcels: [
      { state: "lost", things: [{ returnable: 0 }] },
      { state: "delivered", things: [{ returnable: 1 }] },
      { state: "packed" },
    ],
  });
  expect(await stock()).toMatchObject({ stock: 1, toSend: 0 });
  expect(await bills()).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it("keeps the first inspected coat out of a later reassignment on the same line", async () => {
  const { shop, id, get, things, stock, bills } = await splitReplacement();
  await shop.staff("orders.report", { id, parcel: 3, state: "delivered" });
  await shop.staff("orders.inspect_return", {
    id,
    parcel: 1,
    from: "buyer",
    revision: (await get()).revision,
    once: "coat",
    things,
  });
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 3, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 3 });
  await shop.settle();
  const order = await get();
  expect(order.lines).toMatchObject([{ withBuyer: 1, returned: 1, toSend: 0 }]);
  expect(order.parcels[0]).toMatchObject({
    state: "delivered",
    things: [{ quantity: 2, returned: 1, returnable: 1 }],
  });
  expect(await stock()).toMatchObject({ stock: 2, toSend: 0 });
  expect(await bills()).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it.each([
  { billing: employer, expected: employer },
  { billing: null, expected: { kind: "individual", name: "Asha Verma", place: destination } },
])(
  "keeps $expected.name on the credit and late cash invoice when a lost gift arrives",
  async ({ billing, expected }) => {
    const shop = await cashShop();
    const coat = await addProduct(shop, { sizes: { S: [2000, 1] } });
    const { buyer, place } = await businessCheckout(shop, coat.ids["S"] ?? "", "post");
    const { url } = await place(billing, "cash");
    const order = await buyer.openOrder(url);
    assert.isNotNull(order);
    const { id } = order;
    await shop.staff("orders.send", { id, tracking: null });
    await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
    await shop.staff("orders.cancel", { id });
    await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
    await shop.settle();
    const bills = await shop.staff("invoices.about", { source: "shop", sourceId: id });
    expect(bills).toMatchObject([
      { number: "INV-0001" },
      { corrects: ["INV-0001"] },
      { number: "INV-0002" },
    ]);
    for (const bill of bills) {
      expect((await shop.staff("invoices.get", { id: bill.id })).document.buyer).toEqual(expected);
    }
  },
);

it("keeps a sent gift's recipient and buyer when staff redirect the remaining coat", async () => {
  const shop = await cashShop();
  const coat = await addProduct(shop, { sizes: { S: [2000, 2] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(coat.ids["S"] ?? "", 2);
  const id = await buyer.orderWithCash({ delivery: "post", recipient: "Sam Green" });
  const get = () => shop.staff("orders.get", { order: id });
  const [line] = (await get()).lines;
  assert.isDefined(line);
  const { parcel } = await shop.staff("orders.send", {
    id,
    tracking: null,
    items: [{ line: line.id, quantity: 1 }],
  });
  const contact = { id, ...employee, phone: null, address: destination };
  await shop.staff("orders.change_buyer", {
    ...contact,
    revision: (await get()).revision,
    recipient: "Jane Bell",
  });
  const corrected = await get();
  expect(corrected).toMatchObject({ buyer: employee, recipient: "Jane Bell" });
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ name: "Jane Bell" }]);
  expect(await shop.staff("orders.slips", { orders: [id], only: { parcel } })).toMatchObject([
    { name: "Sam Green" },
  ]);
  await shop.staff("orders.change_buyer", {
    ...contact,
    revision: corrected.revision,
    name: "Asha Varma",
  });
  expect(await get()).toMatchObject({ recipient: "Jane Bell" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.cancel_parcel", { id, parcel: 1, once: "lost" });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.settle();
  const bills = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(bills.at(-1)).toMatchObject({ number: "INV-0002", buyer: "Asha Verma" });
});

it("corrects the first coat invoice alone when a late receipt also covers its last 50p", async () => {
  const { shop, id, bills, payment, goodwill } = await lateCash("same", 1050);
  await shop.settle();
  await shop.staff("orders.correct_invoice", {
    id,
    number: "INV-0001",
    buyer: employer,
    once: "first",
    reason: "Bought for work",
  });
  const input = { id, for: { ...goodwill.for, amount: pounds(1100) } };
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review.parts).toMatchObject([{ payment, amount: pounds(1100) }]);
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "both" },
    verified,
  );
  await shop.settle();
  expect(await bills()).toMatchObject([
    { number: "INV-0001", buyer: employee.name, gross: pounds(2100) },
    { corrects: ["INV-0001"], gross: pounds(1050) },
    { number: "INV-0002", buyer: employee.name, gross: pounds(1050) },
    { corrects: ["INV-0001"], buyer: employee.name, gross: pounds(1050) },
    { number: "INV-0003", buyer: employer.name, gross: pounds(1050) },
    { corrects: ["INV-0002"], buyer: employee.name, gross: pounds(1050) },
    { corrects: ["INV-0003"], buyer: employer.name, gross: pounds(50) },
  ]);
});
