import { expect, it } from "vitest";

import { tidy } from "../../src/tidy.ts";
import { addDeliveries, addProduct, browserOf, day } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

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
  const paying = await guest.goToPay(post);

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
  expect(await guest.order(order?.id ?? "")).toBeNull();
  expect((await atHome.cart()).lines).toMatchObject([{ variantId: small, quantity: 1 }]);
});

it("tells the buyer what is wrong instead of failing", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const small = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  expect(await asha.add(small, 3)).toMatchObject({
    lines: [{ problem: "Only 2 left.", quantity: 3 }],
  });
  expect(await asha.useCode("nothing")).toMatchObject({ codeProblem: "There is no such code." });
  await shop.staff("shop.save_code", {
    code: "BIG",
    takes: { percent: 50 },
    least: pounds(6000),
    from: null,
    until: shop.now() + day,
    most: null,
    isNew: true,
  });
  expect(await asha.useCode("big")).toMatchObject({
    codeProblem: "This code is for orders of £60.00 or more.",
  });
  await shop.advance(2 * day);
  expect(await asha.cart()).toMatchObject({ codeProblem: "This code has ended." });
  expect(await asha.useCode("")).toMatchObject({ codeProblem: null });

  await shop.unpublishProduct(jumper.id);
  const { lines, total } = await asha.cart();
  expect(lines).toMatchObject([{ title: "Moor jumper", problem: "This is no longer sold." }]);
  expect(total).toEqual(pounds(0));
  expect(await asha.set(lines[0]?.id ?? "", 0)).toMatchObject({ count: 0 });
  await expect(asha.checkout()).rejects.toMatchObject({ code: "condition" });
  await expect(asha.add(jumper.id)).rejects.toMatchObject({ code: "not_found" });
});

it("forgets a cart after a month, with everything that says whose it was", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9] } });
  const asha = browserOf(shop, "a-browser");
  await asha.add(jumper.ids["S"] ?? "", 2);
  await asha.agree(await asha.goToPay({ ...post, name: "Asha Verma" }));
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
  await shop.during(tidy());
  expect((await asha.cart()).count).toBe(2);
  await shop.advance(3 * day);
  await shop.during(tidy());
  expect(await mentions()).toEqual([]);
});
