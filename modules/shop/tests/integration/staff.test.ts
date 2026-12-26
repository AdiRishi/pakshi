import { placeIn } from "@repo/addresses";
import { type Permission, productsCollection } from "@repo/definition";
import { readerOf } from "@repo/definition/texts";
import { expect, it } from "vitest";

import { orderSent } from "../../src/orders/emails.ts";
import { addCode, addDeliveries, addProduct, aWhile, browserOf, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

/** An order of one jumper that waits to be sent. */
async function sellOne() {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy(post);
  const subjects = async () => {
    await shop.settle();
    return shop.emails.map(({ to, subject }) => `${to}: ${subject}`);
  };
  return { shop, jumper, asha, id, subjects };
}

it("shows the last order in the preview of an email only to staff who may see orders", async () => {
  const { shop } = await sellOne();
  const preview = (permissions: readonly Permission[]) =>
    shop.during(orderSent.example(readerOf("en", {})), {
      staff: { ...mira, permissions },
    });
  const real = await preview(["settings.edit", "orders.read"]);
  expect(real).toMatchObject({ isReal: true, content: { values: { number: "1001" } } });
  const madeUp = await preview(["settings.edit"]);
  expect(madeUp).toMatchObject({ isReal: false, content: { values: { number: "1282" } } });
});

it("shows staff what nobody can buy: first what isn't counted, then what is nearly gone", async () => {
  const shop = await openShop();
  const low = (atMost: number) => shop.staff("shop.low_stock", { atMost, cursor: null });
  const { ids } = await addProduct(shop, { sizes: { S: [1800, 0], M: [1800, 3], L: [1800, 9] } });
  const gone = await addProduct(shop, { title: "Old mug", sizes: { "": [900, 0] } });
  await shop.unpublishProduct(gone.id);
  await addProduct(shop, { title: "Voucher", sizes: { "": [2000, null] } });
  const scarf = crypto.randomUUID();
  await shop.publishProduct(
    {},
    { title: "Scarf", variants: [{ id: scarf, options: [], price: pounds(3000) }] },
  );
  expect((await low(3)).items).toMatchObject([
    { variant: scarf, title: "Scarf", stock: 0, isCounted: false },
    { variant: ids["S"], title: "Moor jumper", options: { Size: "S" }, stock: 0, isCounted: true },
    { variant: ids["M"], stock: 3 },
  ]);
  expect((await low(0)).items).toHaveLength(2);
});

it("copies a product as a draft whose variants have a stock of their own", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] }, more: { maker: "Olga" } });
  const copy = crypto.randomUUID();
  await shop.staff("shop.copy_product", { product: jumper.id, copy });
  const [draft] = await shop.rows(
    `SELECT revision FROM pakshi_entries WHERE collection = '${productsCollection}' AND id = '${copy}'`,
  );
  await shop.publishProduct({ id: copy, revision: String(draft?.["revision"]) }, {});
  const visitor = browserOf(shop, "asha").visitor;
  const [first, second] = (
    await shop.call(
      "shop.products.list",
      {
        category: null,
        search: null,
        limit: 25,
        cursor: null,
        page: null,
        total: false,
        isAll: false,
        language: "en-GB",
      },
      { visitor },
    )
  ).items;
  expect(first).toMatchObject({
    id: copy,
    slug: "moor-jumper-2",
    maker: "Olga",
    variants: [{ options: { Size: "S" }, price: pounds(1800), inStock: false }],
  });
  expect(second).toMatchObject({ slug: "moor-jumper", variants: [{ inStock: true }] });
});

it("lets staff correct what they sent, and send it again", async () => {
  const { shop, jumper, asha, id, subjects } = await sellOne();
  const toSend = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"])?.toSend;
  await shop.staff("shop.mark_sent", { id, trackingUrl: "https://post.example/WRONG" });
  await shop.staff("shop.correct_sent", {
    id,
    trackingUrl: "https://post.example/AB1",
    tellBuyer: true,
  });
  expect((await subjects()).slice(1)).toEqual([
    "asha@home.example: Your order 1001 is on its way",
    "asha@home.example: Your order 1001 is on its way",
  ]);
  expect(shop.emails.at(-1)?.text).toContain("https://post.example/AB1");

  expect(await toSend()).toBe(0);
  await shop.staff("shop.step_back", { id, from: "sent" });
  expect(await toSend()).toBe(1);
  // Staff find the link again, and the buyer doesn't see it before it is true.
  expect(await asha.order(id)).toMatchObject({ status: "paid", trackingUrl: null });
  expect(await shop.staff("shop.order", { id })).toMatchObject({
    trackingUrl: "https://post.example/AB1",
    toldAt: expect.any(Number),
  });
  await expect(
    shop.staff("shop.correct_sent", { id, trackingUrl: null, tellBuyer: true }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("shop.mark_sent", { id, trackingUrl: null });
  expect(await subjects()).toHaveLength(4);
});

it("writes to the new address of a buyer who changed theirs, and staff find the order by it", async () => {
  const { shop, id, subjects } = await sellOne();
  // A guest placed it, with the address that this account has.
  expect(await shop.opens("asha", null)).toEqual([]);
  const needed = (await shop.opens("asha", "asha@home.example")).map(({ needs }) => needs);
  expect(needed.toSorted()).toEqual(["orders.read", "payments.read"]);
  await shop.changeAddress("asha", "asha@home.example", "asha@work.example");
  const search = "asha@work.example";
  const { items } = await shop.staff("shop.orders", { status: null, search, cursor: null });
  expect(items).toMatchObject([{ id, buyer: { email: "asha@work.example" } }]);
  await shop.staff("shop.mark_sent", { id, trackingUrl: null });
  expect((await subjects()).at(-1)).toBe("asha@work.example: Your order 1001 is on its way");
});

it("corrects the buyer and the address until an order is sent", async () => {
  const { shop, id, subjects } = await sellOne();
  const { address: found } = await shop.staff("shop.order", { id });
  if (!found) throw new Error("The order has no address.");
  const address = placeIn(found);
  const right = {
    id,
    name: "Asha Varma",
    email: "asha.varma@home.example",
    phone: null,
    address: { ...address, line1: "2 Mill Street" },
  };
  await expect(
    shop.staff("shop.change_buyer", { ...right, address: { ...address, country: "IE" } }),
  ).rejects.toThrow("The buyer paid for the delivery to one country");
  await expect(
    shop.staff("shop.change_buyer", { ...right, address: { ...address, postcode: "" } }),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "address.postcode", message: "Please fill this in." }],
  });
  await shop.staff("shop.change_buyer", right);
  const { items } = await shop.staff("shop.orders", {
    status: null,
    search: "varma",
    cursor: null,
  });
  expect(items).toMatchObject([{ id, buyer: { email: "asha.varma@home.example" } }]);
  expect(await shop.staff("shop.order", { id })).toMatchObject({
    address: { line1: "2 Mill Street" },
  });

  await shop.staff("shop.mark_sent", { id, trackingUrl: null });
  await expect(shop.staff("shop.change_buyer", right)).rejects.toMatchObject({ code: "condition" });
  await shop.staff("shop.cancel_order", { id });
  expect((await subjects()).at(-1)).toBe(
    "asha.varma@home.example: Your money goes back: Order 1001",
  );
});

it("shows staff whose money is on its way, and how many orders there are", async () => {
  const { shop, jumper } = await sellOne();
  const ben = browserOf(shop, "ben");
  await ben.add(jumper.ids["S"] ?? "", 2);
  const paying = await ben.goToPay({ ...post, name: "Ben Hale" });
  const { bank } = await ben.agree(paying);
  await shop.pay(bank ?? "", { days: 3 });
  await ben.comeBack(paying);
  expect(await shop.staff("shop.awaited_orders", {})).toMatchObject([
    {
      number: "1002",
      buyer: { name: "Ben Hale" },
      total: pounds(3995),
      things: [{ variant: jumper.ids["S"], quantity: 2 }],
    },
  ]);
  expect(await shop.staff("shop.count_orders", {})).toEqual({
    processing: 1,
    paid: 1,
    ready: 0,
    sent: 0,
    collected: 0,
    cancelled: 0,
  });
});

it("tells a buyer when and where to collect their order, and takes it off the list to pack", async () => {
  const { shop, asha, jumper, subjects } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy({ delivery: "collect" });
  const numbers = async (status: "paid" | "ready") =>
    (await shop.staff("shop.orders", { status, search: "", cursor: null })).items.map(
      ({ number }) => number,
    );
  expect(await numbers("paid")).toEqual(["1001", "1002"]);
  await shop.staff("shop.mark_ready", { id });
  await expect(shop.staff("shop.mark_ready", { id })).rejects.toMatchObject({ code: "condition" });
  expect([await numbers("paid"), await numbers("ready")]).toEqual([["1001"], ["1002"]]);
  expect((await subjects()).slice(2)).toEqual(["asha@home.example: Your order 1002 is ready"]);
  expect(shop.emails.at(-1)?.text).toContain("Collect it in Hebden\nTwo to three days.");
  // The site only knows that it is paid.
  expect(await asha.order(id)).toMatchObject({ status: "paid" });

  await shop.staff("shop.mark_collected", { id });
  const stepBack = (from: "collected" | "ready") => shop.staff("shop.step_back", { id, from });
  await stepBack("collected");
  // A second click on the same button doesn't go back one step more.
  await expect(stepBack("collected")).rejects.toMatchObject({ code: "condition" });
  expect(await numbers("ready")).toEqual(["1002"]);
  await stepBack("ready");
  expect(await numbers("paid")).toEqual(["1001", "1002"]);
});

it("tells staff at the order that the bank refused to give its money back", async () => {
  const { shop, id } = await sellOne();
  await shop.bankAnswersRefunds("refused");
  await shop.staff("shop.cancel_order", { id });
  await shop.settle();
  const order = () => shop.staff("shop.order", { id });
  expect(await order()).toMatchObject({
    status: "cancelled",
    refunded: pounds(2195),
    isBack: false,
    refundProblems: [expect.stringMatching(/^£21\.95 couldn't go back\..* Pakshi tries again\.$/u)],
  });
  // Whoever packs sees no money, and still has to know that some goes back.
  const packer = {
    ...mira,
    permissions: ["orders.fulfil", "orders.read"] satisfies Permission[],
  };
  const { refundProblems } = await shop.staff("shop.order", { id }, { staff: packer });
  expect(refundProblems).toEqual([expect.stringContaining("Money has to go back to the buyer")]);
  await shop.bankAnswersRefunds("done");
  await shop.advance(aWhile * 2);
  expect(await order()).toMatchObject({
    refunded: pounds(2195),
    isBack: true,
    refundProblems: [],
  });
});

it("prints what is left of each order, with the address that it goes to", async () => {
  const { shop, asha, jumper, id } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "", 2, "Wrap it, please");
  const second = await asha.buy({ delivery: "collect" });
  const [line] = (await shop.staff("shop.order", { id: second })).lines;
  await shop.staff("shop.take_back", {
    id: second,
    once: "one-is-torn",
    things: [{ line: line?.id ?? "", quantity: 1, restock: false }],
  });
  expect(await shop.staff("shop.slips", { orders: [second, id] })).toMatchObject([
    {
      number: "1002",
      name: "Asha Verma",
      address: null,
      delivery: "Collect it in Hebden",
      things: [{ title: "Moor jumper", quantity: 1, note: "Wrap it, please" }],
    },
    { number: "1001", address: { city: "Leeds" }, things: [{ quantity: 1, note: null }] },
  ]);
});

it("adds up what was sold in a time, without what was cancelled or came back", async () => {
  const { shop, jumper, asha } = await sellOne();
  const { ids } = await addProduct(shop, { title: "Scarf", sizes: { "": [3000, 9] } });
  await asha.add(ids[""] ?? "", 3);
  await asha.add(jumper.ids["S"] ?? "");
  // The two lines share a pound off, so a third of the scarves isn't a whole number of pence.
  await addCode(shop, { code: "POUND", takes: { amount: pounds(100) } });
  await asha.useCode("POUND");
  const second = await asha.buy(post);
  await asha.add(jumper.ids["S"] ?? "");
  await shop.staff("shop.cancel_order", { id: await asha.buy(post) });
  const [scarves] = (await shop.staff("shop.order", { id: second })).lines;
  await shop.staff("shop.take_back_and_refund", {
    id: second,
    once: "one",
    things: [{ line: scarves?.id ?? "", quantity: 1, restock: true }],
    amount: pounds(3000),
  });
  const until = shop.now() + 1;
  expect(await shop.staff("shop.sales", { from: until - day, until })).toEqual({
    orders: 2,
    // Delivery is free for the second one.
    total: pounds(12_895),
    delivery: pounds(395),
    refunded: pounds(3000),
    things: [
      { variant: ids[""], title: "Scarf", options: {}, quantity: 2, total: pounds(5945) },
      {
        variant: jumper.ids["S"],
        title: "Moor jumper",
        options: { Size: "S" },
        quantity: 2,
        total: pounds(3583),
      },
    ],
  });
});
