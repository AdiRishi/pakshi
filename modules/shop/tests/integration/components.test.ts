import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

async function kit() {
  const shop = await openShop();
  await addDeliveries(shop);
  const { id, ids } = await addProduct(shop, {
    sizes: { Shirt: [2000, 1], Sock: [300, 5], Kit: [2400, 0] },
  });
  const { Shirt: shirt, Sock: sock, Kit: bundle } = ids;
  assert.isDefined(shirt);
  assert.isDefined(sock);
  assert.isDefined(bundle);
  await shop.staff("stock.set_components", {
    variant: bundle,
    revision: 0,
    components: [
      { item: shirt, units: 1 },
      { item: sock, units: 2 },
    ],
  });
  const asha = browserOf(shop, "asha");
  const ben = browserOf(shop, "ben");
  const stock = () => shop.staff("stock.of", { products: [id] });
  const product = () =>
    shop.call("shop.products.get", { by: { id }, language: null }, { visitor: ben.visitor });
  return { shop, stock, product, asha, ben, shirt, sock, bundle };
}

it("one buyer gets the last shirt whether they buy it alone or in a kit", async () => {
  const { shop, stock, asha, ben, shirt, bundle } = await kit();
  await asha.add(bundle);
  await ben.add(shirt);
  const results = await Promise.allSettled([
    asha.buy({ delivery: "post" }),
    ben.buy({ delivery: "post" }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const orders = await shop.staff("orders.list", { show: "to_send", search: null, cursor: null });
  expect(orders.items).toMatchObject([{ number: "1001", missing: 0 }]);
  expect(await stock()).toMatchObject([
    { free: 0, promised: 1, held: 0 },
    { free: results[0]?.status === "fulfilled" ? 3 : 5 },
    { free: 0 },
  ]);
  expect(shop.events.filter((e) => e.name === "payment.paid")).toHaveLength(1);
  expect(await shop.refunds()).toEqual([]);
});

it("counts a held kit against every product using its pieces and releases them on expiry", async () => {
  const { shop, stock, product, asha, bundle } = await kit();
  await asha.add(bundle);
  await asha.checkout();
  const kits = () =>
    shop.call(
      "shop.products.list",
      {
        category: null,
        search: null,
        limit: 10,
        cursor: null,
        language: null,
        options: { Size: "Kit" },
        inStock: true,
      },
      { visitor: asha.visitor },
    );
  expect((await kits()).items).toHaveLength(0);
  expect(await stock()).toMatchObject([
    { held: 1, sellable: 0 },
    { held: 2, sellable: 3 },
    { held: 1, sellable: 0 },
  ]);
  expect((await product())?.variants).toMatchObject([
    { inStock: false },
    { inStock: true },
    { inStock: false },
  ]);
  await shop.advance(aWhile);
  expect((await kits()).items).toHaveLength(1);
  expect(await stock()).toMatchObject([
    { held: 0, sellable: 1 },
    { held: 0, sellable: 5 },
    { held: 0, sellable: 1 },
  ]);
  expect((await product())?.variants).toMatchObject([
    { inStock: true },
    { inStock: true },
    { inStock: true },
  ]);
});

it("allocates a shared piece only once within a basket and returns the sold components on cancellation", async () => {
  const { shop, stock, asha, shirt, bundle } = await kit();
  await asha.add(bundle);
  await shop.advance(1);
  expect(await asha.add(shirt)).toMatchObject({ total: pounds(2400) });
  const url = await asha.checkout();
  expect((await asha.fill(url, await asha.get(url), { delivery: "post" })).location).toBeNull();
  const id = await asha.buy({ delivery: "post", acceptedChanges: "yes" });
  expect(await stock()).toMatchObject([
    { onShelf: 1, promised: 1, free: 0 },
    { onShelf: 5, promised: 2, free: 3 },
    {},
  ]);
  await shop.staff("stock.set_components", {
    variant: bundle,
    revision: 1,
    components: [{ item: shirt, units: 2 }],
  });
  await shop.staff("orders.cancel", { id });
  expect(await stock()).toMatchObject([
    { promised: 0, free: 1 },
    { promised: 0, free: 5 },
    { sellable: 0 },
  ]);
});

it("distinguishes a published size awaiting its first count from a confirmed zero", async () => {
  const shop = await openShop();
  const variant = crypto.randomUUID();
  const { id } = await shop.publishProduct(
    {},
    { title: "Red scarf", variants: [{ id: variant, options: [], price: pounds(1200) }] },
  );
  const product = () =>
    shop.call(
      "shop.products.get",
      { by: { id }, language: null },
      { visitor: browserOf(shop, "ben").visitor },
    );
  expect((await product())?.variants).toMatchObject([{ isCounted: false, inStock: false }]);
  await shop.staff("stock.count", {
    once: "empty",
    changes: [{ variant, product: id, from: 0, to: 0, revision: 0 }],
  });
  expect((await product())?.variants).toMatchObject([{ isCounted: true, inStock: false }]);
  await shop.staff("stock.receive", { once: "one", things: [{ variant, units: 1 }] });
  expect((await product())?.variants).toMatchObject([{ isCounted: true, inStock: true }]);
});

it("keeps a bundle off the packing slip until all its missing pieces arrive", async () => {
  const { shop, stock, asha, shirt, bundle } = await kit();
  await shop.staff("stock.expect", {
    id: "incoming",
    variant: shirt,
    units: 1,
    day: "2027-03-11",
    sells: true,
  });
  await asha.add(bundle, 2);
  const id = await asha.buy({ delivery: "post" });
  expect((await shop.staff("orders.get", { order: id })).lines).toMatchObject([
    { waiting: 1, missing: 0 },
  ]);
  await shop.staff("orders.send", { id, tracking: null });
  expect(await stock()).toMatchObject([
    { onShelf: 0, promised: 1 },
    { onShelf: 3, promised: 2 },
    {},
  ]);
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
  await shop.staff("stock.reschedule", {
    id: "incoming",
    from: "2027-03-11",
    day: "2027-03-18",
    tellBuyers: true,
  });
  await shop.settle();
  expect(shop.emails.at(-1)?.text).toContain("18 March 2027");
  await shop.staff("stock.arrive", { id: "incoming", units: 1 });
  await shop.staff("orders.send", { id, tracking: null });
  expect(await stock()).toMatchObject([
    { onShelf: 0, promised: 0 },
    { onShelf: 1, promised: 0 },
    {},
  ]);
});

it("reserves the full kit for a business order and releases its components exactly once", async () => {
  const { shop, stock, shirt, bundle, ben } = await kit();
  const hold = { id: "phone", lines: [{ variant: bundle, units: 1 }], until: shop.now() + 60000 };
  await shop.staff("stock.reserve", hold);
  await shop.staff("stock.reserve", hold);
  expect((await ben.add(shirt)).total).toEqual(pounds(0));
  await expect(
    shop.staff("stock.reserve", { ...hold, id: "second", lines: [{ variant: shirt, units: 1 }] }),
  ).rejects.toMatchObject({ code: "full" });
  await shop.staff("stock.release", { id: hold.id });
  await shop.staff("stock.release", { id: hold.id });
  await shop.staff("stock.reserve", hold);
  expect((await ben.cart()).total).toEqual(pounds(2000));
  await shop.staff("stock.reserve", { ...hold, id: "second" });
  expect(await stock()).toMatchObject([{ held: 1 }, { held: 2 }, { sellable: 0 }]);
  await shop.advance(60000);
  expect(await stock()).toMatchObject([{ held: 0 }, { held: 0 }, { sellable: 1 }]);
  expect(await shop.staff("stock.reservations", { item: shirt })).toMatchObject([
    { id: "second", status: "expired", units: 1 },
    { id: "phone", status: "released", units: 1 },
  ]);
});

it("shows only complete kits lost to a hold or gained from incoming stock", async () => {
  const { shop, stock, sock, shirt, asha } = await kit();
  await asha.add(sock);
  await asha.checkout();
  await shop.staff("stock.expect", {
    id: "more",
    item: shirt,
    units: 4,
    sells: true,
    day: "2027-03-11",
  });
  expect(await stock()).toMatchObject([
    { incoming: 4, sellable: 5 },
    { held: 1, sellable: 4 },
    {
      onShelf: 1,
      held: 0,
      incoming: 1,
      sells: 1,
      sellable: 2,
      components: expect.arrayContaining([
        { item: shirt, units: 1 },
        { item: sock, units: 2 },
      ]),
    },
  ]);
});

it("holds only the two extra socks when a buyer upgrades the last shirt to a kit", async () => {
  const { shop, asha, shirt, bundle, stock } = await kit();
  await asha.add(shirt);
  const id = await asha.buy({ delivery: "post" });
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  const edit = {
    id,
    revision,
    changes: [{ line: lines[0]!.id, variant: bundle, quantity: 1 }],
    additions: [],
  };
  const { reviewed } = await shop.staff("orders.review_edit", edit);
  const { proposal } = await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed,
    action: { kind: "send", minutes: 20 },
  });
  expect(await stock()).toMatchObject([
    { held: 0, promised: 1, free: 0 },
    { held: 2, promised: 0, free: 5 },
    {},
  ]);
  await shop.staff("orders.decide_edit", {
    id,
    proposal,
    action: { kind: "confirm", buyerApproved: true },
  });
  expect(await stock()).toMatchObject([
    { held: 0, promised: 1, free: 0 },
    { held: 0, promised: 2, free: 3 },
    {},
  ]);
});
