import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, browserOf, day } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

it("keeps a guest cookie that names an account out of the account's cart", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const asha = browserOf(shop, "phone", "asha");
  await asha.add(jumper.ids["S"] ?? "");
  expect((await browserOf(shop, "asha").cart()).lines).toEqual([]);
  expect((await asha.cart()).count).toBe(1);
});

it("keeps a guest's cart when they sign in, and joins it with the one of their account", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9], M: [1800, 9] } });
  const [small = "", medium = ""] = Object.values(jumper.ids);
  const atHome = browserOf(shop, "laptop", "asha");
  await atHome.add(small);
  const guest = browserOf(shop, "phone");
  await guest.add(small, 2);
  await shop.advance(1);
  await guest.add(medium);
  const { url: paying } = await guest.goToPay(post);

  await shop.signIn("phone", "asha");
  const asha = browserOf(shop, "phone", "asha");
  expect((await asha.cart()).lines).toMatchObject([
    { variantId: small, quantity: 3 },
    { variantId: medium, quantity: 1 },
  ]);
  // What they began to pay as a guest is their account's order, and it leaves the rest in the cart.
  const { bank } = await asha.agree(paying);
  await shop.pay(bank ?? "");
  await asha.comeBack(paying);
  const [order] = await atHome.orders();
  expect(order).toMatchObject({ accountId: "asha", total: pounds(5795) });
  // Whoever uses the phone next, after she signed out, sees nothing of it.
  expect(await guest.orders()).toEqual([]);
  expect((await atHome.cart()).lines).toMatchObject([{ variantId: small, quantity: 1 }]);
});

it("keeps what a guest is paying for when their account has an order already", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1], M: [1800, 9] } });
  const atHome = browserOf(shop, "laptop", "asha");
  await atHome.add(jumper.ids["M"] ?? "");
  await atHome.goToPay(post);
  const guest = browserOf(shop, "phone");
  await guest.add(jumper.ids["S"] ?? "");
  const { url: paying, bank } = await guest.goToPay(post);

  await shop.signIn("phone", "asha");
  const asha = browserOf(shop, "phone", "asha");
  const ben = browserOf(shop, "ben");
  expect(await ben.add(jumper.ids["S"] ?? "")).toMatchObject({
    problems: [expect.stringContaining("Moor jumper (S)")],
    total: pounds(0),
  });
  await shop.pay(bank ?? "");
  await asha.comeBack(paying);
  expect(await shop.refunds()).toEqual([]);
  expect((await asha.cart()).lines).toMatchObject([{ variantId: jumper.ids["M"], quantity: 1 }]);
});

it("keeps unavailable lines removable and excludes them from the discount and total", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const small = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  expect(await asha.add(small, 3)).toMatchObject({
    lines: [{ quantity: 3 }],
    problems: [expect.stringContaining("Moor jumper (S)")],
    total: pounds(3600),
  });
  expect(await asha.useCode("nothing")).toMatchObject({
    discount: null,
    problems: [expect.stringContaining("Moor jumper (S)"), expect.stringContaining("no such code")],
  });
  await addCode(shop, {
    code: "BIG",
    takes: { percent: 50 },
    least: pounds(6000),
    until: shop.now() + day,
  });
  expect(await asha.useCode("big")).toMatchObject({
    discount: null,
    problems: [expect.stringContaining("Moor jumper (S)"), expect.stringContaining("£60.00")],
  });
  await shop.advance(2 * day);
  expect(await asha.cart()).toMatchObject({
    discount: null,
    problems: [expect.stringContaining("Moor jumper (S)"), expect.stringContaining("ended")],
  });
  expect(await asha.useCode("")).toMatchObject({
    problems: [expect.stringContaining("Moor jumper (S)")],
    total: pounds(3600),
  });

  await shop.unpublishProduct(jumper.id);
  const { lines, problems, total } = await asha.cart();
  expect(problems).toEqual([expect.stringContaining("Moor jumper (S)")]);
  expect(total).toEqual(pounds(0));
  expect(await asha.set(lines[0]?.id ?? "", 0)).toMatchObject({ count: 0 });
  await expect(asha.checkout()).rejects.toMatchObject({ code: "condition" });
  await expect(asha.add(jumper.id)).rejects.toMatchObject({ code: "not_found" });
});

it("keeps the French checkout and order page when the browser asks for English", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const asha = browserOf(shop, "asha", null, "fr");
  expect(await asha.add(jumper.ids["S"] ?? "", 2)).toMatchObject({
    problems: [expect.stringContaining("1 exemplaire")],
    total: { $money: [1800, "GBP"] },
  });
  const checkout = await asha.checkout();
  const page = await asha.get(checkout);
  expect(page.html).toContain('href="/basket"');
  const { url, bank } = await asha.pressPay(checkout, page, { ...post, acceptedChanges: "yes" });
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(url);
  const id = await asha.orderAt(back);
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    language: "fr",
    total: pounds(2195),
  });
  expect((await asha.get(back.location ?? "")).text).toContain("Merci, Asha Verma");
  await expect(browserOf(shop, "ben", null, "de").cart()).rejects.toMatchObject({
    code: "invalid",
  });
});

it("adds up only what can be bought, as the checkout does", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1], M: [5000, 0] } });
  await addCode(shop, { code: "TEN", takes: { percent: 10 }, least: pounds(1800) });
  await addCode(shop, { code: "MORE", takes: { percent: 10 }, least: pounds(1900) });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await shop.advance(1);
  await asha.add(jumper.ids["M"] ?? "");
  expect(await asha.useCode("more")).toMatchObject({
    discount: null,
    problems: [
      expect.stringContaining("Moor jumper (S)"),
      expect.stringContaining("Moor jumper (M)"),
      expect.stringContaining("£19.00"),
    ],
    total: pounds(1800),
  });
  expect(await asha.useCode("ten")).toMatchObject({
    count: 4,
    discount: { amount: pounds(180) },
    problems: [
      expect.stringContaining("Moor jumper (S)"),
      expect.stringContaining("Moor jumper (M)"),
    ],
    total: pounds(1620),
  });
  expect((await asha.get(await asha.checkout())).text).toContain("Total £20.15");
});

it("forgets a cart after a month, with everything that says whose it was", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9] } });
  const asha = browserOf(shop, "a-browser");
  await asha.add(jumper.ids["S"] ?? "", 2);
  const checkout = await asha.checkout();
  await asha.pressPay(checkout, await asha.get(checkout), post);
  const tables = (await shop.rows("SELECT name FROM sqlite_schema WHERE type = 'table'")).map(
    ({ name }) => String(name),
  );
  const mentions = async () => {
    const ours = tables.filter((name) => /^(?:shop|payments)/u.test(name));
    const all = await Promise.all(ours.map((name) => shop.rows(`SELECT * FROM "${name}"`)));
    return all.flat().filter((row) => /a-browser|asha/iu.test(JSON.stringify(row)));
  };
  expect(await mentions()).not.toEqual([]);
  await shop.advance(29 * day);
  await shop.runJob("shop.tidy", {});
  expect((await asha.cart()).count).toBe(2);
  await shop.advance(3 * day);
  await shop.runJob("shop.tidy", {});
  expect((await asha.cart()).lines).toEqual([]);
  expect((await asha.get(checkout)).status).toBe(404);
  expect(await mentions()).toEqual([]);
});

it("rejects a stale removal and checkout after another tab changes the quantity", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { M: [3000, 2] } });
  const buyer = browserOf(shop, "asha");
  const { revision, lines } = await buyer.add(shirt.ids["M"] ?? "");
  const lineId = lines[0]?.id ?? "";
  const edit = { language: null, revision, lineId };
  const who = { visitor: buyer.visitor };
  const saved = await shop.call("shop.cart.set", { ...edit, quantity: 2 }, who);
  await expect(shop.call("shop.cart.set", { ...edit, quantity: 0 }, who)).rejects.toMatchObject({
    code: "condition",
  });
  const start = { language: null, cameFrom: "/bag", revision };
  await expect(shop.call("shop.checkout", start, who)).rejects.toMatchObject({ code: "condition" });
  expect(await buyer.cart()).toMatchObject({ count: 2, total: pounds(6000) });
  await shop.call("shop.checkout", { ...start, revision: saved.revision }, who);
  expect((await browserOf(shop, "ben").add(shirt.ids["M"] ?? "")).total).toEqual(pounds(0));
});

it("starts a fresh checkout when the guest entered another account's email", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { M: [3000, 2] } });
  const guest = browserOf(shop, "shared");
  await guest.add(shirt.ids["M"] ?? "");
  const url = await guest.checkout();
  await guest.pressPay(url, await guest.get(url), post);
  await shop.signIn("shared", "ben");
  const ben = browserOf(shop, "shared", "ben");
  const fresh = await ben.checkout();
  expect(fresh).not.toBe(url);
  expect((await ben.get(url)).status).toBe(404);
  const checkout = new URL(fresh).pathname.split("/").at(-1) ?? "";
  const opened = await shop.call(
    "shop.open_checkout",
    { language: null, checkout, chosen: {}, from: null },
    { visitor: ben.visitor },
  );
  expect(opened).toMatchObject({ lines: [{ quantity: 1 }], typed: { line1: "" } });
});
