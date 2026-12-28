import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

/** Two buyers want the only use of a code. Asha is at her bank first, and stays there too long. */
async function twoWantOneCode() {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9] } });
  await addCode(shop, { code: "HALF", takes: { percent: 50 }, most: 1 });
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  for (const buyer of [asha, ben]) {
    await buyer.add(jumper.ids["S"] ?? "");
    await buyer.useCode("half");
  }
  const { bank, url } = await asha.goToPay(post);
  expect(await ben.cart()).toMatchObject({ discount: null, total: pounds(1800) });
  const codes = async () => (await shop.staff("shop.codes", { search: "ha", cursor: null })).items;
  expect(await codes()).toMatchObject([{ standing: "used_up", used: 1 }]);
  await shop.advance(aWhile);
  expect(await codes()).toMatchObject([{ standing: "works", used: 0 }]);
  return { shop, asha, ben, lateBank: bank ?? "", url, codes };
}

it("keeps the price that a buyer saw if their money comes late, also when others used the code", async () => {
  const { shop, asha, ben, lateBank, url, codes } = await twoWantOneCode();
  expect(await ben.order(await ben.buy(post))).toMatchObject({ total: { $money: [1295, "GBP"] } });
  await shop.pay(lateBank);
  await shop.compareWithBank();
  const link = (await asha.comeBack(url)).location?.split("/pakshi/order/")[1] ?? "";
  expect(await shop.call("shop.orders.get", { link }, { visitor: asha.visitor })).toMatchObject({
    total: pounds(1295),
    discount: { code: "HALF", amount: pounds(900) },
  });
  expect(await shop.refunds()).toEqual([]);
  expect(await codes()).toMatchObject([{ used: 2, standing: "used_up" }]);
});

it("keeps a code for whoever is paying with it, also when the first buyer starts again", async () => {
  const { shop, asha, ben, codes } = await twoWantOneCode();
  const { url: paying, bank } = await ben.goToPay(post);
  const page = await asha.get(await asha.checkout());
  expect(page.text).toContain("This code has been used up.");
  await shop.pay(bank ?? "");
  await ben.comeBack(paying);
  expect(await codes()).toMatchObject([{ used: 1 }]);
});

it("keeps the new campaign exhausted when staff cancel an order from its predecessor", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 3] } });
  const offer = { code: "WELCOME", takes: { percent: 50 }, most: 1 };
  async function redeem(guest: string) {
    await addCode(shop, offer);
    const buyer = browserOf(shop, guest);
    await buyer.add(jumper.ids["S"] ?? "");
    await buyer.useCode("welcome");
    return buyer.buy(post);
  }
  const first = await redeem("asha");
  await shop.staff("shop.delete_code", { code: offer.code });
  await redeem("ben");
  await shop.staff("orders.cancel", { id: first });
  const codes = await shop.staff("shop.codes", { search: "welcome", cursor: null });
  expect(codes.items).toMatchObject([{ used: 1, standing: "used_up" }]);
});

it("requires confirmation when staff replace a promotion even at the same price", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const offer = { code: "WELCOME", takes: { percent: 50 }, most: 100 };
  await addCode(shop, offer);
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  await buyer.useCode("welcome");
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  await shop.staff("shop.delete_code", { code: offer.code });
  await addCode(shop, offer);
  const refused = await buyer.fill(url, page, post);
  expect(refused.location).toBeNull();
  await addCode(shop, { ...offer, isNew: false, most: 200 });
  expect((await buyer.pressPay(url, refused, post)).bank).toBeTruthy();
});

it("only combines a code with list prices by agreement and preserves that discount after edits", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = jumper.ids["S"] ?? "";
  const market = "default";
  await shop.staff("pricing.save_list", {
    market,
    id: "sale",
    name: "Sale",
    group: null,
    from: null,
    until: null,
    revision: 0,
    prices: [{ variant, price: pounds(1500) }],
  });
  const deal = {
    market,
    id: "launch",
    revision: 0,
    code: "WELCOME",
    group: null,
    combineWithLists: false,
    takes: { percent: 10 },
    least: pounds(2500),
    from: null,
    until: null,
    most: 10,
  };
  await shop.staff("pricing.save_promotion", deal);
  const buyer = browserOf(shop, "asha");
  await buyer.add(variant, 2);
  expect((await buyer.useCode("welcome")).discount).toBeNull();
  const saved = await shop.staff("pricing.promotions", { market, search: "wel", cursor: null });
  expect(saved.items).toMatchObject([{ ...deal, revision: 1 }]);
  const combined = { ...deal, revision: 1, combineWithLists: true };
  await shop.staff("pricing.save_promotion", combined);
  expect((await buyer.cart()).total).toEqual(pounds(2700));
  const order = await buyer.buy(post);
  await shop.staff("pricing.save_promotion", {
    ...combined,
    revision: 2,
    takes: { amount: pounds(500) },
  });
  await shop.staff("pricing.archive_promotion", { id: deal.id, revision: 3 });
  expect(await shop.staff("pricing.quote", { order })).toMatchObject({
    market,
    promotion: { id: "launch", code: "WELCOME", discount: pounds(300) },
    lines: [{ variant, list: "sale", price: pounds(1500), quantity: 2, total: pounds(2700) }],
    delivery: pounds(395),
    total: pounds(3095),
  });
  expect(await buyer.order(order)).toMatchObject({
    discount: { code: "WELCOME", amount: pounds(300) },
    total: pounds(3095),
  });
});
