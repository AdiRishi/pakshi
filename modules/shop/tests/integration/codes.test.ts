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
  const { bank } = await asha.agree(await asha.goToPay(post));
  expect(await ben.cart()).toMatchObject({ codeProblem: "This code has been used up." });
  const codes = async () => (await shop.staff("shop.codes", { search: "ha", cursor: null })).items;
  expect(await codes()).toMatchObject([{ standing: "used_up", used: 1 }]);
  await shop.advance(aWhile);
  expect(await codes()).toMatchObject([{ standing: "works", used: 0 }]);
  return { shop, asha, ben, lateBank: bank ?? "", codes };
}

it("counts a code once, and gives late money back if somebody else has used it", async () => {
  const { shop, ben, lateBank, codes } = await twoWantOneCode();
  expect(await ben.order(await ben.buy(post))).toMatchObject({ total: { $money: [1295, "GBP"] } });
  await shop.pay(lateBank);
  await shop.compareWithBank();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1295 }]);
  expect(await codes()).toMatchObject([{ used: 1 }]);
});

it("keeps a code for whoever is paying with it, also when the first buyer starts again", async () => {
  const { shop, asha, ben, lateBank, codes } = await twoWantOneCode();
  const paying = await ben.goToPay(post);
  const { bank } = await ben.agree(paying);
  await asha.checkout();
  await shop.pay(lateBank);
  await shop.compareWithBank();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1295 }]);
  await shop.pay(bank ?? "");
  await ben.comeBack(paying);
  expect(await shop.refunds()).toHaveLength(1);
  expect(await codes()).toMatchObject([{ used: 1 }]);
});
