import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

async function depositOrder() {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coats = await addProduct(shop, { sizes: { S: [12000, 2], M: [3000, 2], L: [13500, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coats.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const change = async (size: string) => {
    const input = { id, revision, line: lines[0]?.id ?? "", variant: coats.ids[size] ?? "" };
    const { reviewed } = await shop.staff("orders.review_revision", input);
    await shop.staff("orders.apply_revision", { ...input, reviewed, buyerApproved: true });
    await shop.settle();
  };
  return { shop, id, buyer, change, link };
}

it("charges nothing else when the paid deposit covers the revision", async () => {
  const { shop, id, buyer, change, link } = await depositOrder();
  await change("M");
  expect(await buyer.order(id)).toMatchObject({ status: "paid", toPay: null, due: pounds(0) });
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect(shop.heard.filter((e) => e.name === "order.paid")).toHaveLength(1);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
});

it("replaces only an unpaid balance", async () => {
  const { shop, id, buyer, change, link } = await depositOrder();
  await change("L");
  expect((await buyer.agree(link.url)).bank).toBeNull();
  const next = (await buyer.order(id))?.toPay;
  assert.isOk(next);
  expect(next.amount).toEqual(pounds(10500));
  const { bank } = await buyer.agree(next.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(next.url);
  expect(await buyer.order(id)).toMatchObject({ status: "paid", paid: pounds(13500), toPay: null });
});
