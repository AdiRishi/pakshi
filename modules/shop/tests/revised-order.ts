import { assert } from "vitest";

import { addDeliveries, addProduct, browserOf } from "./buyer.ts";
import { openShop } from "./site.ts";

export async function clothingShop() {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, {
    title: "Oxford shirt",
    sizes: { M: [3000, 4], L: [3000, 2] },
  });
  const coats = await addProduct(shop, {
    title: "Field coat",
    sizes: { M: [6000, 2], L: [6000, 1], XL: [7200, 1] },
  });
  const shirt = shirts.ids["M"];
  const medium = coats.ids["M"];
  const large = coats.ids["L"];
  const xl = coats.ids["XL"];
  assert.isDefined(shirt);
  assert.isDefined(medium);
  assert.isDefined(large);
  assert.isDefined(xl);

  const place = async (guest: string) => {
    const buyer = browserOf(shop, guest);
    await buyer.add(shirt, 2);
    await buyer.add(medium);
    const id = await buyer.buy({ delivery: "post" });
    const balance = (await buyer.order(id))?.toPay;
    if (balance) {
      const { bank } = await buyer.agree(balance.url);
      assert.isNotNull(bank);
      await shop.pay(bank);
      await buyer.comeBack(balance.url);
    }
    const get = () => shop.staff("orders.get", { order: id });
    const { lines, payment } = await get();
    const sent = lines.find((line) => line.variant === shirt);
    const coat = lines.find((line) => line.variant === medium);
    assert.isDefined(sent);
    assert.isDefined(coat);
    await shop.staff("orders.send", {
      id,
      items: [{ line: sent.id, quantity: 2 }],
      tracking: "SHIRTS",
    });
    await shop.settle();
    const { revision } = await get();
    const change = { id, revision, line: coat.id, variant: large };
    return { id, buyer, payment, get, change, sent };
  };
  return { shop, shirts, coats, medium, large, xl, place };
}

export async function shippedBeforeIncrease() {
  const { shop, shirts, coats, place, xl } = await clothingShop();
  const order = await place("sophie");
  await coats.changePrices({ XL: 7800 });
  const edit = { ...order.change, variant: xl };
  const { reviewed } = await shop.staff("orders.review_revision", edit);
  await shop.staff("orders.apply_revision", { ...edit, reviewed, buyerApproved: true });
  await shop.settle();
  return { shop, shirts, coats, ...order };
}
