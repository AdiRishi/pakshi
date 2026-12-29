import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, aWhile, browserOf } from "../buyer.ts";
import { day, openShop, pounds } from "../site.ts";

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
  const codes = async () =>
    (await shop.staff("pricing.promotions", { search: "ha", cursor: null })).items;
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
    const { id: campaign } = await addCode(shop, offer);
    const buyer = browserOf(shop, guest);
    await buyer.add(jumper.ids["S"] ?? "");
    await buyer.useCode("welcome");
    return { campaign, order: await buyer.buy(post) };
  }
  const first = await redeem("asha");
  await shop.staff("pricing.archive_promotion", { id: first.campaign, revision: 1 });
  await redeem("ben");
  await shop.staff("orders.cancel", { id: first.order });
  const codes = await shop.staff("pricing.promotions", { search: "welcome", cursor: null });
  expect(codes.items).toMatchObject([{ used: 1, standing: "used_up" }]);
});

it("requires confirmation when staff replace a promotion even at the same price", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const offer = { code: "WELCOME", takes: { percent: 50 }, most: 100 };
  const first = await addCode(shop, offer);
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  await buyer.useCode("welcome");
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  await shop.staff("pricing.archive_promotion", { id: first.id, revision: 1 });
  const second = await addCode(shop, offer);
  const refused = await buyer.fill(url, page, post);
  expect(refused.location).toBeNull();
  await shop.staff("pricing.save_promotion", { ...second, most: 200 });
  expect(
    (await buyer.pressPay(url, refused, { ...post, acceptedChanges: "yes" })).bank,
  ).toBeTruthy();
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

it("moves a promotion to another code at once, or leaves it as it was", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const spring = await addCode(shop, { code: "SPRING", takes: { percent: 50 } });
  await addCode(shop, { code: "TAKEN", takes: { percent: 10 } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  const next = { ...spring, id: crypto.randomUUID(), revision: 0 };
  const replaces = { id: spring.id, revision: 1, uses: "new" as const };
  await expect(
    shop.staff("pricing.save_promotion", { ...next, code: "TAKEN", replaces }),
  ).rejects.toMatchObject({ code: "duplicate" });
  expect((await buyer.useCode("spring")).total).toEqual(pounds(900));
  await shop.staff("pricing.save_promotion", { ...next, code: "SUMMER", replaces });
  expect(await buyer.useCode("spring")).toMatchObject({
    discount: null,
    problems: ["There is no such code."],
  });
  expect((await buyer.useCode("summer")).total).toEqual(pounds(900));
  await expect(
    shop.staff("pricing.save_promotion", { ...spring, revision: 0, code: "SUMMER" }),
  ).rejects.toMatchObject({ code: "duplicate" });
});

it("lists promotions of all markets by whether buyers can use them now", async () => {
  const shop = await openShop();
  await shop.staff("pricing.save_market", {
    id: "north",
    name: "North",
    currency: "GBP",
    countries: ["GB"],
    revision: 0,
  });
  const takes = { percent: 10 };
  const now = shop.now();
  await addCode(shop, { code: "NOW", takes });
  await addCode(shop, { code: "LATER", takes, from: now + day, market: "north" });
  await addCode(shop, { code: "PAST", takes, until: now - day });
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  await addCode(shop, { code: "ONCE", takes, most: 1 });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  await buyer.useCode("once");
  await buyer.buy(post);
  const codesThat = async (standing: "works" | "not_yet" | "over" | "used_up") => {
    const { items } = await shop.staff("pricing.promotions", {
      standing,
      search: "",
      cursor: null,
    });
    return items.map((one) => [one.code, one.standing]);
  };
  expect(await codesThat("works")).toEqual([["NOW", "works"]]);
  expect(await codesThat("not_yet")).toEqual([["LATER", "not_yet"]]);
  expect(await codesThat("over")).toEqual([["PAST", "over"]]);
  expect(await codesThat("used_up")).toEqual([["ONCE", "used_up"]]);
});

it("moves only the uses that are left when staff save, and never lifts a limit by itself", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9] } });
  const summer = await addCode(shop, { code: "SUMMER", takes: { percent: 50 }, most: 3 });
  const use = async (guest: string, code: string) => {
    const buyer = browserOf(shop, guest);
    await buyer.add(jumper.ids["S"] ?? "");
    await buyer.useCode(code);
    return buyer;
  };
  const listed = async () =>
    (await shop.staff("pricing.promotions", { search: "", cursor: null })).items;
  const move = (from: string, code: string, most: number | null, uses: "remaining" | "new") =>
    shop.staff("pricing.save_promotion", {
      ...summer,
      id: code,
      revision: 0,
      code,
      most,
      replaces: { id: from, revision: 1, uses },
    });
  // Staff saw three uses left. One buyer pays and another is at the bank before they save.
  await (await use("asha", "summer")).buy(post);
  await (await use("ben", "summer")).goToPay(post);
  await move(summer.id, "AUTUMN", null, "remaining");
  expect(await listed()).toMatchObject([{ code: "AUTUMN", most: 1, used: 0 }]);

  await (await use("cleo", "autumn")).buy(post);
  await expect(move("AUTUMN", "WINTER", null, "remaining")).rejects.toMatchObject({
    code: "condition",
    message: "The old code has no uses left. Choose a limit for the new one.",
  });
  expect(await listed()).toMatchObject([{ code: "AUTUMN", standing: "used_up" }]);
  await move("AUTUMN", "WINTER", 20, "new");
  expect(await listed()).toMatchObject([{ code: "WINTER", most: 20, used: 0 }]);
});
