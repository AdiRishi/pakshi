import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { mira, openShop } from "../site.ts";

async function sellingTea() {
  const shop = await openShop({ seller: false });
  await addDeliveries(shop);
  await allowCash(shop);
  const tea = await addProduct(shop, { title: "Tea", sizes: { S: [3000, 8] } });
  const variant = tea.ids["S"] ?? "";
  const place = async (guest: string) => {
    const buyer = browserOf(shop, guest);
    await buyer.add(variant);
    const id = await buyer.orderWithCash();
    const order = await buyer.order(id);
    assert.isOk(order);
    return order;
  };
  return { shop, place, variant };
}

it("never opens a different order for a buyer's old number after repeated restores", async () => {
  const { shop, place } = await sellingTea();
  const kept = await place("asha");
  expect(kept.number).toBe("1001");
  const restore = await shop.backUp();
  await restore();
  const lost = await place("ada");
  await restore();
  const current = await place("raja");
  expect(current.id).not.toBe(lost.id);
  expect(current.number).not.toBe(lost.number);

  const get = (order: string) => shop.staff("orders.get", { order });
  expect(await get("#1001")).toMatchObject({ id: kept.id, number: "1001" });
  expect(await get(current.number)).toMatchObject({ id: current.id });
  expect(await get(`#${current.number}`)).toMatchObject({ id: current.id });
  await expect(get(lost.number)).rejects.toMatchObject({ code: "not_found" });
  await expect(get("1002")).rejects.toMatchObject({ code: "not_found" });

  const packer = { ...mira, permissions: ["orders.read", "orders.fulfil"] as const };
  for (const staff of [mira, packer]) {
    const find = async (search: string) =>
      (await shop.staff("orders.list", { search, show: "all", cursor: null }, { staff })).items;
    expect(await find(current.number)).toMatchObject([{ id: current.id }]);
    expect(await find(`#${current.number}`)).toMatchObject([{ id: current.id }]);
    expect(await find(`#${lost.number}`)).toEqual([]);
    expect(await find("#1002")).toEqual([]);
  }
});

it("leaves numbers from over ten thousand intervening sales out of the new series", async () => {
  const { shop, place } = await sellingTea();
  const restore = await shop.backUp();
  // Skip the first 9,999 sales and issue both numbers at the old recovery boundary.
  await shop.rows("UPDATE shop_last_number SET number = 10999");
  const lost = await place("ada");
  expect(lost.number).toBe("11000");
  const later = await place("ben");
  expect(later.number).toBe("11001");
  await restore();
  const next = await place("raja");
  expect([lost.number, later.number]).not.toContain(next.number);
  await expect(shop.staff("orders.get", { order: lost.number })).rejects.toMatchObject({
    code: "not_found",
  });
});

it("starts independent series for two copies of one portable backup", async () => {
  const { shop, place } = await sellingTea();
  const restore = await shop.backUp();
  const manifest = crypto.randomUUID();
  const load = async () => {
    await restore();
    // A portable restore completes the marker already in the downloaded file.
    await shop.rows("UPDATE pakshi_restores SET id = ?", manifest);
  };
  await load();
  const first = await place("ada");
  const second = await place("ben");
  expect(first.number).toMatch(/^R[0-9A-F]+-[0-9A-F]+-1001$/u);
  expect(second.number).toBe(first.number.replace(/1001$/u, "1002"));
  await load();
  expect((await place("raja")).number).not.toBe(first.number);
});

it("carries the buyer's recovered order number through dispatch and sales", async () => {
  const { shop, place, variant } = await sellingTea();
  const restore = await shop.backUp();
  await restore();
  const { id, number } = await place("ada");
  expect(shop.emails.at(-1)?.subject).toContain(number);
  expect(shop.heard).toMatchObject([{ name: "order.placed", event: { order: { id, number } } }]);
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ number }]);
  const history = await shop.staff("stock.history", { variant, cursor: null });
  expect(history.items[0]?.order).toEqual({ id, number });
  await shop.staff("orders.send", { id, tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  await shop.settle();
  const payments = await shop.staff("money.payments", {
    search: "asha",
    show: "all",
    cursor: null,
  });
  expect(payments.items).toMatchObject([{ title: `Order ${number}` }]);
  const range = { from: 0, until: shop.now() + 1 };
  expect(await shop.staff("shop.sales", range)).toMatchObject({ recent: [{ id, number }] });
  const { csv } = await shop.staff("shop.export_orders", range);
  expect(csv.split("\r\n")[1]?.split(",")[0]).toBe(number);
});
