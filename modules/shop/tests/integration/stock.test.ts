import { expect, it } from "vitest";

import { addDeliveries, addProduct, aWhile, browserOf, day, stockOf } from "../buyer.ts";
import { minute, openShop } from "../site.ts";

const post = { delivery: "post" };

it("sells the last one once, and says so to the other buyer before they pay", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1], M: [1800, 5] } });
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  await Promise.all([asha, ben].map((buyer) => buyer.add(jumper.ids["S"] ?? "")));
  await shop.advance(1000);
  await ben.add(jumper.ids["M"] ?? "");

  const paying = await asha.goToPay(post);
  expect(await ben.cart()).toMatchObject({ lines: [{ problem: "This is sold out." }, {}] });
  const page = await ben.get(await ben.checkout());
  expect(page.text).toContain("Moor jumper is sold out, so it isn't in your order.");
  expect(page.text).toContain("Before delivery £18.00");

  // Asha leaves the page of the bank open for longer than Pakshi keeps the jumper.
  const { bank } = await asha.agree(paying);
  await shop.advance(aWhile);
  const id = await ben.buy(post);
  expect(await ben.order(id)).toMatchObject({ lines: [{ options: { Size: "S" } }, {}] });
  await shop.pay(bank ?? "");
  await shop.compareWithBank();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 2195 }]);
  expect(await stockOf(shop, jumper.id).then((of) => of(jumper.ids["S"]))).toEqual({
    stock: 0,
    held: 0,
    toSend: 1,
  });
});

it("leaves the last one to a buyer who is paying when late money comes for it", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  for (const buyer of [asha, ben]) await buyer.add(jumper.ids["S"] ?? "");
  const late = await asha.agree(await asha.goToPay(post));
  await shop.advance(aWhile);
  const paying = await ben.goToPay({ ...post, name: "Ben Hale" });
  const { bank } = await ben.agree(paying);
  await shop.pay(late.bank ?? "");
  await shop.compareWithBank();
  expect(await shop.refunds()).toHaveLength(1);
  await shop.pay(bank ?? "");
  await ben.comeBack(paying);
  expect(await shop.refunds()).toHaveLength(1);
  expect(shop.events).toMatchObject([
    { name: "order.paid", event: { order: { buyer: { name: "Ben Hale" } } } },
  ]);
});

it("gives the money back if it comes when somebody else has bought the last one", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const paying = await asha.goToPay(post);
  const { bank } = await asha.agree(paying);
  await shop.pay(bank ?? "", { days: 3 });
  expect((await asha.comeBack(paying)).text).toContain("Your payment is on its way");
  expect((await asha.cart()).count).toBe(0);

  // Staff find out that there is none, and then the one that is left goes to somebody else.
  const change = (from: number, to: number) =>
    shop.staff("shop.change_stock", {
      once: crypto.randomUUID(),
      changes: [{ product: jumper.id, variant: jumper.ids["S"] ?? "", from, to }],
    });
  await change(1, 0);
  await shop.advance(4 * day);
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 2195 }]);
  expect(shop.events).toEqual([]);
  expect(shop.emails).toMatchObject([{ subject: "Your money goes back: Order 1001" }]);
  expect(await asha.get(`${paying}/back`)).toMatchObject({
    text: expect.stringContaining("Your money goes back"),
  });
});

it("never sells more than there is, however many buyers pay at the same moment", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 3] } });
  const buyers = Array.from({ length: 6 }, (_, index) => browserOf(shop, `buyer-${index}`));
  await Promise.all(buyers.map((buyer) => buyer.add(jumper.ids["S"] ?? "")));
  const bought = await Promise.allSettled(buyers.map((buyer) => buyer.buy(post)));
  expect(bought.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
  await shop.advance(minute);
  expect(shop.events).toHaveLength(3);
  expect(await shop.refunds()).toEqual([]);
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 0,
    held: 0,
    toSend: 3,
  });
});

it("lets staff correct the stock while somebody pays, and serves whoever came first", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 2] } });
  const size = jumper.ids["S"] ?? "";
  const [asha, ben] = [browserOf(shop, "asha"), browserOf(shop, "ben")];
  for (const buyer of [asha, ben]) await buyer.add(size);
  const first = await asha.goToPay(post);
  await shop.advance(1000);
  const second = await ben.goToPay(post);

  // Mira counts one on the shelf, where the list says two.
  const correction = {
    once: "mira-counts",
    changes: [{ product: jumper.id, variant: size, from: 2, to: 1 }],
  };
  await shop.staff("shop.change_stock", correction);
  await shop.staff("shop.change_stock", correction);
  expect((await ben.agree(second)).next.text).toContain("This is no longer available");
  const { bank } = await asha.agree(first);
  await shop.pay(bank ?? "");
  await asha.comeBack(first);
  expect((await stockOf(shop, jumper.id))(size)).toEqual({ stock: 0, held: 1, toSend: 1 });

  // She has the old number on her screen when five more arrive.
  await expect(
    shop.staff("shop.change_stock", {
      once: "wrong",
      changes: [{ product: jumper.id, variant: size, from: 1, to: 0 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("shop.change_stock", {
    once: "a-parcel",
    changes: [{ product: jumper.id, variant: size, from: 1, to: 6 }],
  });
  expect((await stockOf(shop, jumper.id))(size)).toMatchObject({ stock: 5 });
  expect((await ben.agree(second)).bank).not.toBeNull();
  expect(await shop.staff("shop.stock_changes", { variant: size })).toContainEqual({
    from: 1,
    to: 6,
    at: expect.any(Number),
    by: "Mira",
  });
});

it("says that something is sold out if staff counted it away while the buyer had the page open", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const variant = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(variant);
  await asha.checkout();
  const changes = [{ product: jumper.id, variant, from: 1, to: 0 }];
  await shop.staff("shop.change_stock", { once: "count", changes });
  const page = await asha.get(await asha.checkout());
  expect(page.text).toContain("Nothing is left to order");
});
