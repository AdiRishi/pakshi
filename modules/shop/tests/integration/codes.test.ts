import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { openShop } from "../site.ts";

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
  const { bank } = await asha.goToPay(post);
  expect(await ben.cart()).toMatchObject({ problems: ["This code has been used up."] });
  const codes = async () => (await shop.staff("shop.codes", { search: "ha", cursor: null })).items;
  expect(await codes()).toMatchObject([{ standing: "used_up", used: 1 }]);
  await shop.advance(aWhile);
  expect(await codes()).toMatchObject([{ standing: "works", used: 0 }]);
  return { shop, asha, ben, lateBank: bank ?? "", codes };
}

it("keeps the price that a buyer saw if their money comes late, also when others used the code", async () => {
  const { shop, ben, lateBank, codes } = await twoWantOneCode();
  expect(await ben.order(await ben.buy(post))).toMatchObject({ total: { $money: [1295, "GBP"] } });
  await shop.pay(lateBank);
  await shop.compareWithBank();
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
