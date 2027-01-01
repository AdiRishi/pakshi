import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { openShop } from "../site.ts";

async function twoLocations() {
  const shop = await openShop({ hear: ["stock.changed"] });
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 4] } });
  const item = ids["S"];
  assert.isDefined(item);
  const second = await shop.staff("stock.save_location", {
    id: "north",
    name: "North",
    active: true,
    pickup: false,
    instructions: null,
    address: null,
    revision: 0,
  });
  const inventory = () => shop.staff("stock.item", { item });
  const count = (once: string, revision: number, units: number) =>
    shop.staff("stock.count_level", { once, location: second.id, item, revision, units });
  return { shop, id, item, second, inventory, count };
}

it("counts a warehouse independently, rejects stale counts and keeps zero distinct from unknown", async () => {
  const { shop, inventory, count, second } = await twoLocations();
  expect((await inventory()).levels).toMatchObject([
    { onShelf: 4 },
    { location: "north", isCounted: false, onShelf: 0 },
  ]);
  await count("empty", 0, 0);
  expect((await inventory()).levels).toMatchObject([
    { onShelf: 4 },
    { isCounted: true, onShelf: 0, revision: 1 },
  ]);
  await count("found", 1, 2);
  await count("found", 1, 2);
  await expect(count("stale", 1, 12)).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff("stock.save_location", { ...second, active: false }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await inventory()).toMatchObject({
    free: 6,
    levels: [{ onShelf: 4 }, { onShelf: 2, available: 2 }],
  });
});

it("allocates held and committed pieces once across warehouses and consumes the assigned stock on dispatch", async () => {
  const { shop, item, inventory, count } = await twoLocations();
  await count("found", 0, 3);
  await addDeliveries(shop);
  const asha = browserOf(shop, "asha");
  await asha.add(item, 5);
  await asha.checkout();
  expect((await inventory()).levels).toMatchObject([
    { held: 4, available: 0 },
    { held: 1, available: 2 },
  ]);
  const id = await asha.buy({ delivery: "post" });
  expect((await inventory()).levels).toMatchObject([
    { committed: 4, held: 0 },
    { committed: 1, held: 0, available: 2 },
  ]);
  const { parcel } = await shop.staff("orders.send", { id, tracking: null });
  expect((await inventory()).levels).toMatchObject([
    { committed: 0, onShelf: 0 },
    { committed: 0, onShelf: 2 },
  ]);
  expect((await shop.staff("orders.get", { order: id })).parcels).toMatchObject([
    {
      picks: [
        { item, location: "main", units: 4 },
        { item, location: "north", units: 1 },
      ],
    },
  ]);
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  expect((await shop.staff("orders.get", { order: id })).parcels).toMatchObject([{ picks: [] }]);
  expect((await inventory()).levels).toMatchObject([
    { onShelf: 4, committed: 4 },
    { onShelf: 3, committed: 1 },
  ]);
});

it("tracks components that are not sold separately and shows every affected variant", async () => {
  const { shop, id, item } = await twoLocations();
  const created = { once: "create", name: "Spare button" };
  const button = await shop.staff("stock.create_item", created);
  expect(await shop.staff("stock.create_item", created)).toEqual(button);
  await shop.staff("stock.set_components", {
    variant: item,
    revision: 0,
    components: [
      { item, units: 1 },
      { item: button.id, units: 2 },
    ],
  });
  expect(await shop.staff("stock.of", { products: [id] })).toMatchObject([
    { sellable: 0, isCounted: false },
  ]);
  await shop.staff("stock.count_level", {
    location: "north",
    item: button.id,
    units: 5,
    once: "buttons",
    revision: 0,
    note: "Box 84",
  });
  expect(await shop.staff("stock.of", { products: [id] })).toMatchObject([
    { sellable: 2, isCounted: true },
  ]);
  await shop.settle();
  expect(shop.events.at(-1)).toMatchObject({
    name: "stock.changed",
    event: { item: button.id, reason: "counted", units: 5 },
  });
  expect(await shop.staff("stock.item", { item: button.id })).toMatchObject({
    name: "Spare button",
    variants: [{ product: id, variant: item, units: 2 }],
  });
  expect(await shop.staff("stock.history", { item: button.id, cursor: null })).toMatchObject({
    items: [{ location: "north", units: 5, free: 5, note: "Box 84", by: "Mira" }],
  });
});

it("keeps a short transfer open, counts good receipts once and never sells damaged units", async () => {
  const { shop, item, inventory } = await twoLocations();
  const trip = { id: "van-9", from: "main", to: "north", lines: [{ item, units: 4 }] };
  await shop.staff("stock.transfer", trip);
  await shop.staff("stock.transfer", trip);
  expect(await inventory()).toMatchObject({
    free: 0,
    levels: [{ onShelf: 0 }, { onShelf: 0, inTransit: 4 }],
  });
  const receipt = {
    id: trip.id,
    once: "box-a",
    lines: [{ item, received: 1, damaged: 1, missing: 0 }],
  };
  await Promise.all([
    shop.staff("stock.receive_transfer", receipt),
    shop.staff("stock.receive_transfer", receipt),
  ]);
  expect(await inventory()).toMatchObject({
    free: 1,
    levels: [{ onShelf: 0 }, { onShelf: 1, inTransit: 2 }],
  });
  const read = () => shop.staff("stock.transfers", { item });
  expect(await read()).toMatchObject([
    { id: trip.id, lines: [{ item, units: 4, received: 1, damaged: 1, remaining: 2 }] },
  ]);
  const excess = {
    id: trip.id,
    once: "box-b",
    lines: [{ item, received: 3, damaged: 0, missing: 0 }],
  };
  await expect(shop.staff("stock.receive_transfer", excess)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.staff("stock.receive_transfer", {
    ...excess,
    lines: [{ item, received: 1, damaged: 0, missing: 1 }],
  });
  expect(await read()).toMatchObject([
    { lines: [{ received: 2, damaged: 1, missing: 1, remaining: 0 }] },
  ]);
  expect(await inventory()).toMatchObject({
    free: 2,
    levels: [{ onShelf: 0 }, { onShelf: 2, inTransit: 0 }],
  });
  expect(await shop.staff("stock.history", { item, cursor: null })).toMatchObject({
    items: [
      { reason: "transfer_in", source: trip.id, location: "north", units: 1, free: 2 },
      { reason: "transfer_in", source: trip.id, location: "north", units: 1, free: 1 },
      { reason: "transfer_out", source: trip.id, location: "main", units: -4, free: 0 },
      { reason: "counted", units: 4 },
    ],
  });
});

it("leaves the checkout reservation intact when staff try to transfer those pieces", async () => {
  const { shop, item, inventory } = await twoLocations();
  await addDeliveries(shop);
  const asha = browserOf(shop, "asha");
  await asha.add(item, 3);
  await asha.checkout();
  const trip = { id: "van", from: "main", to: "north", lines: [{ item, units: 2 }] };
  await expect(shop.staff("stock.transfer", trip)).rejects.toMatchObject({ code: "condition" });
  expect(await inventory()).toMatchObject({
    held: 3,
    free: 4,
    levels: [{ onShelf: 4, available: 1 }, { inTransit: 0 }],
  });
  await shop.staff("stock.transfer", { ...trip, lines: [{ item, units: 1 }] });
  expect(await inventory()).toMatchObject({
    held: 3,
    free: 3,
    levels: [{ onShelf: 3, available: 0 }, { inTransit: 1 }],
  });
});

it("receives a supplier delivery in parts at the chosen warehouse without counting advance sales twice", async () => {
  const { shop, item, inventory } = await twoLocations();
  const delivery = {
    id: "incoming",
    item,
    location: "north",
    day: "2027-03-11",
    units: 8,
    sells: true,
  };
  await shop.staff("stock.expect", delivery);
  const box = { id: delivery.id, once: "first", units: 3, partial: true };
  await shop.staff("stock.arrive", box);
  await shop.staff("stock.arrive", box);
  await shop.staff("stock.expect", delivery);
  expect(await inventory()).toMatchObject({
    free: 7,
    levels: [{ onShelf: 4 }, { onShelf: 3, incoming: 5 }],
  });
  expect(await shop.staff("stock.expected", { variant: item })).toMatchObject([
    { item, location: "north", units: 5 },
  ]);
  expect(
    (await shop.staff("stock.list", { show: "expected", search: null, cursor: null })).items,
  ).toMatchObject([{ sellable: 12 }]);
  await shop.staff("stock.arrive", { id: "incoming", units: 4 });
  expect(await inventory()).toMatchObject({
    free: 11,
    levels: [{ onShelf: 4 }, { onShelf: 7, incoming: 0 }],
  });
  expect(await shop.staff("stock.expected", { item })).toEqual([]);
});

it("keeps the till and receiving open at main without drawing damaged stock from North", async () => {
  const { shop, item, inventory, id } = await twoLocations();
  const fromTill = { once: "till", reason: "sold", things: [{ variant: item, units: 2 }] } as const;
  await shop.staff("stock.transfer", {
    id: "van",
    from: "main",
    to: "north",
    lines: [{ item, units: 1 }],
  });
  await shop.staff("stock.take_out", fromTill);
  await shop.staff("stock.receive_transfer", {
    id: "van",
    once: "arrived",
    lines: [{ item, received: 1, damaged: 0, missing: 0 }],
  });
  await shop.staff("stock.receive", { once: "parcel", things: [{ variant: item, units: 1 }] });
  await expect(
    shop.staff("stock.take_out", {
      once: "damage",
      reason: "damaged",
      things: [{ variant: item, units: 3 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff("stock.count", {
      once: "all",
      changes: [{ variant: item, product: id, revision: 1, from: 3, to: 0 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await inventory()).toMatchObject({
    free: 3,
    levels: [
      { location: "main", onShelf: 2 },
      { location: "north", onShelf: 1 },
    ],
  });
});

it("receives a delivery again after a restore that forgot it, and only once", async () => {
  const shop = await openShop();
  const { id: item } = await shop.staff("stock.create_item", { once: "make", name: "Scarf" });
  const receive = (once: string, units: number) =>
    shop.staff("stock.adjust", {
      once,
      location: "main",
      reason: "received",
      lines: [{ item, units }],
      note: null,
    });
  await receive("kept", 3);
  const restore = await shop.backUp();
  await receive("forgotten", 2);
  await restore();
  await receive("kept", 3);
  await receive("forgotten", 2);
  await receive("forgotten", 2);
  await expect(receive("kept", 4)).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  expect(await shop.staff("stock.item", { item })).toMatchObject({ levels: [{ onShelf: 5 }] });
});

it("knows a delivery that an earlier version of Pakshi wrote down", async () => {
  const shop = await openShop();
  const { id: item } = await shop.staff("stock.create_item", { once: "make", name: "Scarf" });
  const delivery = {
    once: "before-update",
    location: "main",
    reason: "received",
    lines: [{ item, units: 2 }],
    note: null,
  } as const;
  await shop.staff("stock.adjust", delivery);
  expect(
    await shop.rows("SELECT request FROM shop_stock_actions WHERE once = 'before-update'"),
  ).toEqual([{ request: `["adjust","main","received",[["${item}",2]],null]` }]);
  // Expected deliveries had no row of this kind before.
  const expected = {
    id: "ship",
    item,
    location: "main",
    day: "2027-03-20",
    units: 4,
    note: null,
    sells: false,
  } as const;
  await shop.staff("stock.expect", expected);
  await shop.rows("DELETE FROM shop_stock_actions WHERE once = 'ship'");
  await shop.staff("stock.expect", expected);
  await expect(shop.staff("stock.expect", { ...expected, units: 5 })).rejects.toMatchObject({
    earlier: "saved",
  });
  expect(await shop.staff("stock.expected", { item })).toHaveLength(1);
});
