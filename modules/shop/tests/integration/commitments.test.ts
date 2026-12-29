import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { openShop } from "../site.ts";

it("keeps the original kit's pieces committed through a split dispatch after the kit changes", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, {
    sizes: { Socks: [500, 8], Hat: [900, 2], Kit: [1000, 0] },
  });
  const { Socks: socks, Hat: hat, Kit: kit } = ids;
  assert.isDefined(socks);
  assert.isDefined(hat);
  assert.isDefined(kit);
  await shop.staff("stock.set_components", {
    variant: kit,
    revision: 0,
    components: [{ item: socks, units: 2 }],
  });
  const asha = browserOf(shop, "asha");
  await asha.add(kit, 2);
  const first = await asha.buy({ delivery: "post" });

  await shop.staff("stock.set_components", {
    variant: kit,
    revision: 1,
    components: [{ item: hat, units: 1 }],
  });
  const ben = browserOf(shop, "ben");
  await ben.add(kit);
  await ben.add(socks);
  const second = await ben.buy({ delivery: "post" });

  const promised = () => shop.staff("stock.commitments", { item: socks });
  expect(await promised()).toMatchObject([
    { id: first, units: 4 },
    { id: second, units: 1 },
  ]);
  const [line] = (await shop.staff("orders.get", { order: first })).lines;
  assert.isDefined(line);
  await shop.staff("orders.send", {
    id: first,
    items: [{ line: line.id, quantity: 1 }],
    tracking: null,
  });
  expect(await promised()).toMatchObject([
    { id: first, units: 2 },
    { id: second, units: 1 },
  ]);
  expect(await shop.staff("stock.item", { item: socks })).toMatchObject({
    free: 3,
    promised: 3,
    levels: [{ onShelf: 6 }],
  });
});
