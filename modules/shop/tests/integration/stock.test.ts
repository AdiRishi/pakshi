import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, aWhile, browserOf, day, stockOf } from "../buyer.ts";
import { minute, openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

it("counts only unreserved pieces in another buyer's cart total until the hold expires", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = jumper.ids["S"];
  assert.isDefined(variant);
  const asha = browserOf(shop, "asha");
  const ben = browserOf(shop, "ben");
  await asha.add(variant, 2);
  await asha.goToPay(post);
  expect(await ben.add(variant, 5)).toMatchObject({ total: pounds(5400) });
  await shop.advance(aWhile);
  expect(await ben.cart()).toMatchObject({ total: pounds(9000), problems: [] });
});

it("shows a one-piece shortage when a payment arrives after the expired hold sold to another buyer", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1], M: [1800, 5] } });
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  await Promise.all([asha, ben].map((buyer) => buyer.add(jumper.ids["S"] ?? "")));
  await shop.advance(1000);
  await ben.add(jumper.ids["M"] ?? "");

  const { bank } = await asha.goToPay(post);
  expect(await ben.cart()).toMatchObject({ total: pounds(1800) });
  await ben.checkout();

  // Asha leaves the page of the bank open for longer than Pakshi keeps the jumper.
  await shop.advance(aWhile);
  const id = await ben.buy(post);
  expect(await ben.order(id)).toMatchObject({ lines: [{ options: { Size: "S" } }, {}] });
  await shop.pay(bank ?? "");
  await shop.compareWithBank();
  // Asha has paid, so she has an order as well, and staff decide who has to wait.
  expect(await shop.refunds()).toEqual([]);
  expect(await stockOf(shop, jumper.id).then((of) => of(jumper.ids["S"]))).toEqual({
    stock: -1,
    held: 0,
    toSend: 2,
  });
  const waiting = await shop.staff("orders.list", { show: "to_send", search: null, cursor: null });
  expect(waiting.items).toMatchObject([
    { number: "1001", missing: 0 },
    { number: "1002", missing: 1 },
  ]);
  expect(await shop.attention()).toMatchObject([{ count: 1 }]);
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await shop.attention()).toEqual([]);
});

it("keeps the stock committed while payment takes three days to settle", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const { url: paying, bank } = await asha.goToPay(post);
  await shop.pay(bank ?? "", { days: 3 });
  expect((await asha.comeBack(paying)).location).toMatch(/^\/pakshi\/order\//u);
  expect((await asha.cart()).count).toBe(0);
  const stock = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"]);
  expect(await stock()).toEqual({ stock: 0, held: 0, toSend: 1 });
  await shop.advance(4 * day);
  expect(shop.events).toMatchObject([
    { name: "order.paid", event: { order: { number: "1001" } } },
    { name: "payment.paid" },
  ]);
  expect(shop.emails).toMatchObject([{ subject: expect.stringContaining("Order 1001") }]);
});

it("never sells more than there is, however many buyers pay at the same moment", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 3] } });
  const buyers = Array.from({ length: 6 }, (_, index) => browserOf(shop, `buyer-${index}`));
  await Promise.all(buyers.map((buyer) => buyer.add(jumper.ids["S"] ?? "")));
  const bought = await Promise.allSettled(buyers.map((buyer) => buyer.buy(post)));
  expect(bought.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
  await shop.advance(minute);
  expect(shop.events.filter(({ name }) => name === "order.paid")).toHaveLength(3);
  expect(shop.events.filter(({ name }) => name === "payment.paid")).toHaveLength(3);
  expect(await shop.refunds()).toEqual([]);
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 0,
    held: 0,
    toSend: 3,
  });
});

it("refuses a second count based on the same shelf number", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const [seen] = await shop.staff("stock.of", { products: [jumper.id] });
  const { product, variant, onShelf: from, revision } = seen!;
  const changes = [{ product, variant, from, revision, to: 8 }];
  await shop.staff("stock.count", { once: "mira", changes });
  await expect(
    shop.staff("stock.count", {
      once: "mira",
      changes: [{ product, variant, from: 8, to: 11, revision: revision + 1 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("stock.count", { once: "priya", changes })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await shop.staff("stock.of", { products: [jumper.id] })).toMatchObject([
    { onShelf: 8, free: 8 },
  ]);
});

it("lets staff correct the stock while somebody pays, and serves whoever came first", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const size = jumper.ids["S"] ?? "";
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  for (const buyer of [asha, ben]) await buyer.add(size);
  const { url: first, bank } = await asha.goToPay(post);
  await shop.advance(1000);
  await ben.goToPay(post);
  const checkout = await ben.checkout();

  // Mira counts one on the shelf, where the list says two.
  const correction = {
    once: "mira-counts",
    changes: [{ product: jumper.id, variant: size, revision: 1, from: 2, to: 1 }],
  };
  await shop.staff("stock.count", correction);
  await shop.staff("stock.count", correction);
  expect((await ben.get(checkout)).text).toContain("Nothing is left to order");
  await shop.pay(bank ?? "");
  await asha.comeBack(first);
  expect((await stockOf(shop, jumper.id))(size)).toEqual({ stock: 0, held: 1, toSend: 1 });

  // She has the old number on her screen when Asha's leaves.
  const { items } = await shop.staff("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  await shop.staff("orders.send", { id: items[0]?.id ?? "", tracking: null });
  await expect(
    shop.staff("stock.count", {
      once: "wrong",
      changes: [{ product: jumper.id, variant: size, revision: 2, from: 1, to: 0 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  const parcel = { once: "a-parcel", note: "From Harris", things: [{ variant: size, units: 5 }] };
  await shop.staff("stock.receive", parcel);
  await shop.staff("stock.receive", parcel);
  expect((await stockOf(shop, jumper.id))(size)).toMatchObject({ stock: 5 });
  expect((await ben.pressPay(checkout, await ben.get(checkout), post)).bank).not.toBeNull();
  expect(await shop.staff("stock.history", { variant: size, cursor: null })).toMatchObject({
    items: [
      { reason: "received", units: 5, free: 5, by: "Mira", note: "From Harris" },
      { reason: "ordered", units: -1, free: 0, order: { number: "1001" } },
      { reason: "counted", units: -1, free: 1 },
      { reason: "counted", units: 2, free: 2 },
    ],
    nextCursor: null,
  });
});

it("blocks a stale checkout when staff count the last unit off the shelf", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const variant = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(variant);
  const checkout = await asha.checkout();
  const quote = await asha.get(checkout);
  expect(quote.text).toContain("£21.95");
  const changes = [{ product: jumper.id, variant, revision: 1, from: 1, to: 0 }];
  await shop.staff("stock.count", { once: "count", changes });
  const refused = await asha.fill(checkout, quote, post);
  expect(refused.location).toBeNull();
  expect(refused.text).toContain("Nothing is left to order");
  expect((await asha.get(await asha.checkout())).text).toContain("Nothing is left to order");
  expect(await asha.cart()).toMatchObject({ count: 1, total: pounds(0) });
  expect(
    (await shop.staff("money.payments", { show: "all", search: "", cursor: null })).items,
  ).toEqual([]);
});

it("lets the latest order wait if something breaks that is sold already", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const variant = jumper.ids["S"] ?? "";
  for (const name of ["asha", "ben"]) {
    const buyer = browserOf(shop, name);
    await buyer.add(variant);
    await buyer.buy(post);
  }
  const breaks = (once: string, units: number) =>
    shop.staff("stock.take_out", { once, reason: "damaged", things: [{ variant, units }] });
  await breaks("wet box", 1);
  expect((await stockOf(shop, jumper.id))(variant)).toEqual({ stock: -1, held: 0, toSend: 2 });
  const { items } = await shop.staff("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  expect(items.map(({ number, missing }) => [number, missing])).toEqual([
    ["1001", 0],
    ["1002", 1],
  ]);
  // One is left on the shelf.
  await expect(breaks("another", 2)).rejects.toMatchObject({ code: "condition" });
  // The first call worked, so another number under its name is a mistake.
  await expect(breaks("wet box", 2)).rejects.toMatchObject({ code: "condition" });
});

it("counts again what never ran out, without what is promised to orders", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, null] } });
  const variant = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(variant, 3);
  await asha.buy(post);
  const count = (once: string, revision: number, from: number | null, to: number | null) =>
    shop.staff("stock.count", {
      once,
      changes: [{ product: jumper.id, variant, revision, from, to }],
    });
  await count("ten", 1, null, 10);
  expect((await stockOf(shop, jumper.id))(variant)).toEqual({ stock: 7, held: 0, toSend: 3 });
  await expect(count("ten", 1, null, 4)).rejects.toMatchObject({ code: "condition" });
  // A colleague still sees that it never runs out.
  await expect(count("late", 1, null, 4)).rejects.toMatchObject({ code: "condition" });
  await count("endless", 2, 10, null);
  expect((await stockOf(shop, jumper.id))(variant)).toMatchObject({ stock: null });
});

it("uses the shop warning number unless a size has its own, and clears an exception", async () => {
  const shop = await openShop();
  const { id, ids } = await addProduct(shop, {
    sizes: { S: [900, 5], M: [900, 5], L: [900, 6], XL: [900, null] },
  });
  const small = ids["S"] ?? "";
  const large = ids["L"] ?? "";
  const warnings = () => shop.staff("stock.list", { show: "warnings", search: null, cursor: null });
  const changes = [
    { variant: small, lowAt: 5 },
    { variant: large, lowAt: 7 },
  ];
  await shop.staff("stock.set_warnings", { usual: 6, changes });
  expect(await warnings()).toMatchObject({
    usual: 6,
    items: [
      { variant: ids["M"], lowAt: null },
      { variant: large, lowAt: 7 },
    ],
  });
  await shop.staff("stock.set_warnings", { changes: [{ variant: small, lowAt: null }] });
  expect(await shop.staff("stock.of", { products: [id] })).toMatchObject([
    { variant: small, lowAt: null, isLow: true },
    { isLow: true },
    { isLow: true },
    { isLow: false },
  ]);
  await expect(
    shop.staff("stock.set_warnings", {
      usual: 3,
      changes: [...changes, { variant: "missing", lowAt: 1 }],
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await warnings()).toMatchObject({
    usual: 6,
    items: [{ variant: small }, { variant: ids["M"] }, { variant: large }],
  });
});

it("sends one email per day with just the sizes newly low, including one that recovered", async () => {
  const shop = await openShop();
  const { ids } = await addProduct(shop, {
    sizes: { S: [900, 2], M: [900, 3], L: [900, 4], XL: [900, null] },
  });
  const tell = () => shop.runJob("shop.low_stock", {});
  const small = ids["S"] ?? "";
  await tell();
  expect(shop.emails).toHaveLength(1);
  expect(shop.emails[0]?.text).toContain("Moor jumper, S");
  expect(shop.emails[0]?.text).toContain("Moor jumper, M");
  expect(shop.emails[0]?.text).not.toContain("Moor jumper, L");
  await shop.staff("stock.receive", { once: "delivery", things: [{ variant: small, units: 2 }] });
  await shop.staff("stock.take_out", {
    reason: "sold",
    once: "market",
    things: Object.values(ids).map((variant) => ({ variant, units: 1 })),
  });
  await tell();
  expect(shop.emails).toHaveLength(1);
  await shop.advance(day);
  await tell();
  expect(shop.emails[1]?.text).toContain("Moor jumper, S");
  expect(shop.emails[1]?.text).toContain("Moor jumper, L");
  expect(shop.emails[1]?.text).not.toContain("Moor jumper, M");
  expect(shop.emails[1]?.text).not.toContain("Moor jumper, XL");
  await shop.advance(day);
  await tell();
  expect(shop.emails).toHaveLength(2);
});

it("reports no change in free units for a delivery of unlimited stock", async () => {
  const shop = await openShop({ hear: ["stock.changed"] });
  const { ids } = await addProduct(shop, { sizes: { S: [1200, null] } });
  const variant = ids["S"];
  assert.isDefined(variant);
  await shop.staff("stock.receive", { once: "delivery", things: [{ variant, units: 5 }] });
  await shop.settle();
  expect(shop.events.at(-1)).toMatchObject({
    name: "stock.changed",
    event: { reason: "received", item: variant, units: 0 },
  });
  const history = await shop.staff("stock.history", { variant, cursor: null });
  expect(history.items[0]).toMatchObject({ reason: "received", units: 0, free: null });
});
