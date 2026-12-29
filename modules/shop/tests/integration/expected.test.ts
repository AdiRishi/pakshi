import { expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf, stockOf } from "../buyer.ts";
import { day, openShop } from "../site.ts";

const post = { delivery: "post" };
const first = "2027-03-11";
const second = "2027-03-17";

async function waitingForStock() {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 0] } });
  const variant = jumper.ids["S"] ?? "";
  const delivery = { id: "loom", variant, day: first, units: 2, sells: true, note: "Box 42" };
  const asha = browserOf(shop, "asha");
  const ben = browserOf(shop, "ben");
  const expected = () => shop.staff("stock.expected", { variant });
  const order = (id: string) => shop.staff("orders.get", { order: id });
  return { shop, variant, delivery, asha, ben, expected, order, jumper };
}

it("shows the new day before payment, on the receipt and on the order, and tells the waiting buyer once", async () => {
  const { shop, asha, delivery, variant, jumper, expected, order } = await waitingForStock();
  await shop.staff("stock.expect", delivery);
  const product = await shop.call(
    "shop.products.get",
    { by: { id: jumper.id }, language: null },
    { visitor: asha.visitor },
  );
  expect(product?.variants).toMatchObject([{ inStock: true, comesOn: first }]);
  expect(await asha.add(variant)).toMatchObject({ lines: [{ comesOn: first }] });
  const url = await asha.checkout();
  const seen = await asha.get(url);
  expect(seen.text).toMatch(/in stock on 11 March 2027.*Pay £21.95/u);
  await shop.staff("stock.reschedule", {
    id: delivery.id,
    from: first,
    day: second,
    tellBuyers: false,
  });
  expect((await asha.fill(url, seen, post)).text).toMatch(
    /changed since.*in stock on 17 March 2027/u,
  );
  const id = await asha.buy(post);
  expect(shop.emails[0]?.text).toContain("in stock on 17 March 2027");
  expect(await order(id)).toMatchObject({ comesOn: second, waiting: 1, missing: 0 });
  expect(await expected()).toMatchObject([
    { waiting: 1, buyers: [{ name: "Asha Verma", number: "1001" }] },
  ]);
  expect(await shop.attention()).toEqual([]);
  const change = { id: delivery.id, from: second, day: first, tellBuyers: true };
  await shop.staff("stock.reschedule", change);
  await shop.staff("stock.reschedule", change);
  await shop.settle();
  expect(shop.emails.map(({ subject }) => subject)).toEqual([
    "Your receipt: Order 1001",
    "The date has changed for order 1001",
  ]);
  expect(shop.emails[1]?.text).toContain("in stock on 11 March 2027");
  const page = await asha.order(id);
  expect(page?.lines).toMatchObject([{ comesOn: first }]);
  expect((await asha.get(page?.url ?? "")).text).toContain("in stock on 11 March 2027");
});

it("packs a short delivery once, oldest first, and reports only the uncovered piece", async () => {
  const { shop, asha, ben, delivery, variant, expected, order, jumper } = await waitingForStock();
  await shop.staff("stock.expect", delivery);
  await asha.add(variant);
  const older = await asha.buy(post);
  await ben.add(variant);
  const newer = await ben.buy({ ...post, name: "Ben" });
  expect(await expected()).toMatchObject([{ waiting: 2 }]);
  const line = (await order(newer)).lines[0]?.id ?? "";
  const send = () =>
    shop.staff("orders.send", { id: newer, tracking: null, items: [{ line, quantity: 1 }] });
  await expect(send()).rejects.toMatchObject({ code: "condition" });
  await shop.advance(2 * day);
  expect(await shop.attention()).toEqual([{ title: "Overdue deliveries", count: 1 }]);
  for (const _ of [1, 2]) await shop.staff("stock.arrive", { id: delivery.id, units: 1 });
  expect(await expected()).toEqual([]);
  expect((await stockOf(shop, jumper.id))(variant)).toEqual({ stock: -1, held: 0, toSend: 2 });
  expect(await shop.attention()).toEqual([{ title: "Things that are missing", count: 1 }]);
  expect(await order(older)).toMatchObject({ comesOn: null, waiting: 0, missing: 0 });
  expect(await order(newer)).toMatchObject({
    comesOn: null,
    waiting: 0,
    missing: 1,
    lines: [{ missing: 1 }],
  });
  expect(
    (await shop.staff("orders.list", { show: "to_send", search: null, cursor: null })).items,
  ).toMatchObject([
    { number: "1001", missing: 0 },
    { number: "1002", missing: 1 },
  ]);
  await expect(send()).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.send", { id: older, tracking: null });
  expect(await order(older)).toMatchObject({ status: "sent" });
});

it("reserves only deliveries open for sale and gives the last unit to one checkout", async () => {
  const { shop, asha, ben, delivery, variant } = await waitingForStock();
  await shop.staff("stock.expect", { ...delivery, sells: false });
  expect(await asha.add(variant)).toMatchObject({ problems: ["Moor jumper (S) is sold out."] });
  const last = { ...delivery, id: "last", units: 1 };
  await shop.staff("stock.expect", last);
  await shop.staff("stock.expect", last);
  await ben.add(variant);
  const bought = await Promise.allSettled([asha.buy(post), ben.buy(post)]);
  expect(bought.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(await shop.staff("stock.expected", { variant })).toMatchObject([
    { waiting: 1 },
    { waiting: 0 },
  ]);
});

it("quotes the last delivery needed across separate cart lines, without selling overdue units", async () => {
  const { shop, asha, delivery, variant } = await waitingForStock();
  await shop.staff("stock.receive", { once: "start", things: [{ variant, units: 1 }] });
  await shop.staff("stock.expect", delivery);
  await shop.staff("stock.expect", { ...delivery, day: second, id: "more" });
  await asha.add(variant);
  await asha.add(variant, 2, "For Ben");
  await asha.add(variant, 1, "Wrapped");
  expect((await asha.cart()).lines).toMatchObject([
    { comesOn: null },
    { comesOn: first },
    { comesOn: second },
  ]);
  await shop.advance(2 * day);
  expect(await asha.cart()).toMatchObject({
    lines: [{ comesOn: null }, { comesOn: null }, { comesOn: null }],
    problems: ["Moor jumper (S) is sold out.", "Moor jumper (S) is sold out."],
  });
});

it("requires a fresh slip before a bulk send if another piece can now leave", async () => {
  const { shop, asha, delivery, variant, order } = await waitingForStock();
  await shop.staff("stock.receive", { once: "one", things: [{ variant, units: 1 }] });
  await shop.staff("stock.expect", delivery);
  await asha.add(variant, 2);
  const id = await asha.buy(post);
  const print = () => shop.staff("orders.slips", { orders: [id] });
  const send = { id, tracking: "RM1", canTakeBack: true };
  expect(await print()).toMatchObject([{ things: [{ quantity: 1 }], later: [{ quantity: 1 }] }]);
  await shop.staff("stock.arrive", { id: delivery.id, units: 2 });
  const { lines, revision } = await order(id);
  const pair = { line: lines[0]!.id, quantity: 2 };
  const batch = {
    ...send,
    items: [{ ...pair, of: 2 }],
    revision,
    once: "both",
    checkSlip: true,
  };
  expect(
    await shop.staff("orders.slips", { orders: [id], only: { items: [pair] }, preview: true }),
  ).toMatchObject([{ things: [{ quantity: 2 }] }]);
  await expect(shop.staff("orders.send", { ...send, checkSlip: false })).rejects.toThrow(/slip/u);
  await expect(shop.staff("orders.send", batch)).rejects.toThrow(/slip/u);
  expect((await order(id)).parcels).toEqual([]);
  expect(await print()).toMatchObject([{ things: [{ quantity: 2 }], later: [] }]);
  await shop.staff("orders.send", batch);
  expect((await order(id)).parcels).toMatchObject([{ things: [{ quantity: 2 }] }]);
});

it("separates pieces with a date from those still without one on the order and in the email", async () => {
  const { shop, asha, delivery, variant } = await waitingForStock();
  await shop.staff("stock.expect", { ...delivery, units: 1 });
  await shop.staff("stock.expect", { ...delivery, id: "second", day: second });
  await asha.add(variant, 3);
  const id = await asha.buy(post);
  await shop.staff("stock.arrive", { id: delivery.id, units: 0 });
  await shop.staff("stock.reschedule", {
    id: "second",
    from: second,
    day: "2027-03-20",
    tellBuyers: true,
  });
  await shop.settle();
  const page = await asha.order(id);
  expect(page?.lines).toMatchObject([{ quantity: 3, waiting: 2, missing: 1 }]);
  for (const text of [(await asha.get(page?.url ?? "")).text, shop.emails.at(-1)?.text]) {
    expect(text).toContain("Moor jumper, S × 2. We expect this in stock on 20 March 2027.");
    expect(text).toContain("Moor jumper, S × 1. We don't have a date yet.");
  }
});

it("releases a cancelled preorder even when staff say they put nothing back", async () => {
  const { shop, asha, ben, delivery, variant, order, jumper } = await waitingForStock();
  await shop.staff("stock.expect", delivery);
  await asha.add(variant, 2);
  const id = await asha.buy(post);
  const line = (await order(id)).lines[0]?.id ?? "";
  await shop.staff("orders.take_back", {
    id,
    once: "drop",
    from: "shelf",
    things: [{ line, quantity: 1, restock: false }],
  });
  expect(await ben.add(variant)).toMatchObject({ problems: [], lines: [{ comesOn: first }] });
  await shop.staff("stock.arrive", { id: delivery.id, units: 2 });
  expect(await shop.staff("stock.of", { products: [jumper.id] })).toMatchObject([
    { onShelf: 2, free: 1, promised: 1 },
  ]);
});

it("calls an overdue delivery late on the buyer's order until it moves", async () => {
  const { shop, asha, delivery, variant } = await waitingForStock();
  await shop.staff("stock.expect", delivery);
  await asha.add(variant);
  const id = await asha.buy(post);
  await shop.advance(2 * day);
  const page = await asha.order(id);
  expect(page?.lines).toMatchObject([{ late: 1, comesOn: null }]);
  const { text } = await asha.get(page?.url ?? "");
  expect(text).toContain("This delivery is late.");
  expect(text).not.toContain("in stock on 11 March");
});

it("reports the same free units in the low stock email as on Home", async () => {
  const { shop, asha, delivery, variant } = await waitingForStock();
  await shop.staff("stock.expect", { ...delivery, units: 30 });
  await asha.add(variant);
  await asha.buy(post);
  await shop.runJob("shop.low_stock", {});
  expect(
    (await shop.staff("stock.list", { show: "warnings", search: null, cursor: null })).items,
  ).toMatchObject([{ available: 29 }]);
  expect(shop.emails.at(-1)?.text).toMatch(/Moor jumper, S\s+29/u);
});

it("keeps the product name and size on a delivery after unpublishing", async () => {
  const { shop, delivery, jumper } = await waitingForStock();
  await shop.staff("stock.expect", delivery);
  await shop.unpublishProduct(jumper.id);
  await shop.settle();
  const { items } = await shop.staff("stock.list", {
    show: "expected",
    search: null,
    cursor: null,
  });
  expect(items).toMatchObject([{ title: "Moor jumper", options: { Size: "S" }, isOnSale: false }]);
});

it("collects cash only for the pieces ready to leave while the rest wait for stock", async () => {
  const { shop, asha, delivery, variant, order } = await waitingForStock();
  await allowCash(shop, { fee: 200 });
  await shop.staff("stock.expect", delivery);
  await shop.staff("stock.receive", { once: "first", things: [{ variant, units: 1 }] });
  await asha.add(variant, 2);
  const id = await asha.orderWithCash();
  expect(await order(id)).toMatchObject({ waiting: 1, comesOn: first });
  const slips = await shop.staff("orders.slips", { orders: [id] });
  expect(slips).toMatchObject([
    { things: [{ quantity: 1 }], later: [{ quantity: 1 }], collect: "£23.00" },
  ]);
  await shop.staff("orders.send", { id, tracking: null });
  expect((await order(id)).parcels).toMatchObject([{ collect: { $money: [2300, "GBP"] } }]);
});
