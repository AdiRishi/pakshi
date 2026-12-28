import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { openShop, pounds, type Shop } from "../site.ts";

type Show = "all" | "low" | "out" | "uncounted" | "expected";
const listed = async (shop: Shop, show: Show, more: { search?: string; location?: string } = {}) =>
  (await shop.staff("stock.items", { show, search: null, cursor: null, ...more })).items.map(
    ({ name }) => name,
  );

async function clothingShop() {
  const shop = await openShop();
  const { ids } = await addProduct(shop, {
    title: "Moor jumper",
    sizes: { S: [1800, 4], M: [1800, 0] },
  });
  const { S: small } = ids;
  assert(small !== undefined);
  await shop.publishProduct(
    {},
    { title: "Uncounted scarf", variants: [{ id: "scarf", options: [], price: pounds(900) }] },
  );
  await shop.staff("stock.save_location", {
    id: "north",
    name: "North",
    active: true,
    pickup: false,
    instructions: null,
    address: null,
    revision: 0,
  });
  return { shop, small };
}

it("tells an item that nobody counted from an empty shelf and from one held for a checkout", async () => {
  const { shop, small } = await clothingShop();
  expect(await listed(shop, "uncounted")).toEqual(["Uncounted scarf"]);
  expect(await listed(shop, "out")).toEqual(["Moor jumper, M"]);
  await addDeliveries(shop);
  const asha = browserOf(shop, "asha");
  await asha.add(small, 4);
  await asha.checkout();
  expect(await listed(shop, "out")).toEqual(["Moor jumper, M", "Moor jumper, S"]);
  const { items } = await shop.staff("stock.items", { show: "all", search: null, cursor: null });
  expect(items).toMatchObject([
    { isCounted: true, free: 4, held: 4, levels: [{ onShelf: 4, held: 4, available: 0 }, {}] },
    { isCounted: true, free: 0, held: 0, levels: [{ onShelf: 0, available: 0 }, {}] },
    { isCounted: false, levels: [{ isCounted: false }, { isCounted: false }] },
  ]);
});

it("narrows the items to one warehouse and lists what still has no count there", async () => {
  const { shop, small } = await clothingShop();
  const north = { location: "north" };
  expect(await listed(shop, "all", north)).toEqual([]);
  expect(await listed(shop, "uncounted", north)).toHaveLength(3);
  const van = { id: "van", from: "main", to: "north", lines: [{ item: small, units: 3 }] };
  await shop.staff("stock.transfer", van);
  expect(await listed(shop, "expected", north)).toEqual(["Moor jumper, S"]);
  expect(await listed(shop, "expected", { location: "main" })).toEqual([]);
  await shop.staff("stock.receive_transfer", {
    id: van.id,
    once: "box",
    lines: [{ item: small, received: 2, damaged: 0, missing: 0 }],
  });
  expect(await listed(shop, "all", north)).toEqual(["Moor jumper, S"]);
  expect(await shop.staff("stock.transfers", { closed: true })).toEqual([]);
  await shop.staff("stock.receive_transfer", {
    id: van.id,
    once: "rest",
    lines: [{ item: small, received: 0, damaged: 0, missing: 1 }],
  });
  expect(await shop.staff("stock.transfers", {})).toEqual([]);
  expect(await shop.staff("stock.transfers", { closed: true })).toMatchObject([{ id: van.id }]);
});

it("lists the parts of a kit and finds them by the name of the kit", async () => {
  const { shop, small } = await clothingShop();
  const { ids } = await addProduct(shop, { title: "Winter set", sizes: { One: [4000, 0] } });
  const kit = ids["One"];
  assert(kit !== undefined);
  const box = await shop.staff("stock.create_item", { once: "box", name: "Gift box" });
  await shop.staff("stock.set_components", {
    variant: kit,
    revision: 0,
    components: [
      { item: small, units: 1 },
      { item: box.id, units: 1 },
    ],
  });
  expect(await listed(shop, "all", { search: "winter" })).toEqual(["Gift box", "Moor jumper, S"]);
  expect(await listed(shop, "uncounted")).toEqual(["Gift box", "Uncounted scarf"]);
});

it("takes damaged pieces off the shelf they lay on, once, and never more than there were", async () => {
  const { shop, small } = await clothingShop();
  const adjust = (once: string, reason: "received" | "damaged", units: number) =>
    shop.staff("stock.adjust", {
      once,
      reason,
      location: "north",
      lines: [{ item: small, units }],
      note: "Wet box",
    });
  await adjust("pallet", "received", 6);
  await adjust("wet", "damaged", 2);
  await adjust("wet", "damaged", 2);
  await expect(adjust("wet", "damaged", 3)).rejects.toMatchObject({ code: "condition" });
  await expect(adjust("more", "damaged", 5)).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("stock.item", { item: small })).toMatchObject({
    free: 8,
    levels: [{ onShelf: 4 }, { location: "north", onShelf: 4 }],
  });
  const { items } = await shop.staff("stock.history", { item: small, cursor: null });
  expect(items.slice(0, 2)).toMatchObject([
    { reason: "damaged", location: "north", units: -2, note: "Wet box", by: "Mira" },
    { reason: "received", location: "north", units: 6 },
  ]);
});

it("names the orders that an item is promised to until they are sent", async () => {
  const { shop, small } = await clothingShop();
  await addDeliveries(shop);
  const asha = browserOf(shop, "asha");
  await asha.add(small, 3);
  const id = await asha.buy({ delivery: "post" });
  const promised = () => shop.staff("stock.commitments", { item: small });
  expect(await promised()).toMatchObject([{ id, name: "Asha Verma", units: 3 }]);
  await shop.staff("orders.send", { id, tracking: null });
  expect(await promised()).toEqual([]);
});
