import { placeIn } from "@repo/addresses";
import { openDraft } from "@repo/data";
import { type Permission, productsCollection } from "@repo/definition";
import { inEnglish, readerOf } from "@repo/definition/texts";
import { assert, expect, it } from "vitest";

import { orderSent } from "../../src/orders/emails.ts";
import { shopModule } from "../../src/runtime.ts";
import { addCode, addDeliveries, addProduct, aWhile, browserOf, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds } from "../site.ts";

const post = { delivery: "post" };

it("reports a failed nightly shop cleanup to staff who manage site settings", () => {
  const failure = shopModule.explainJob?.("shop.tidy", {});
  assert.isDefined(failure);
  expect(failure.needs).toBe("settings.edit");
  expect(inEnglish(failure.title)).toContain("nightly shop cleanup");
});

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
    return shop.emails.map(
      ({ to, subject }) => `${typeof to === "string" ? to : to.staff}: ${subject}`,
    );
  };
  return { shop, jumper, asha, id, subjects };
}

it("shows the last order in the preview of an email only to staff who may see orders", async () => {
  const { shop } = await sellOne();
  const preview = (permissions: readonly Permission[]) =>
    shop.during(orderSent.example(readerOf("en", {}), "latest"), {
      staff: { ...mira, permissions },
    });
  const real = await preview(["settings.edit", "orders.read"]);
  expect(real).toMatchObject({
    isReal: true,
    content: { values: { number: "1001", name: "Asha Verma" } },
  });
  const madeUp = await preview(["settings.edit"]);
  expect(madeUp.isReal).toBe(false);
  expect(madeUp.content.values).toMatchObject({ number: expect.stringMatching(/\S/u) });
  expect(madeUp.content.values.number).not.toBe("1001");
  expect(JSON.stringify(madeUp.content)).not.toMatch(/Asha Verma|1 Mill Street|Leeds/u);
  expect(madeUp.content.url).not.toBe(real.content.url);
});

it("shows staff what nobody can buy: first what isn't counted, then what is nearly gone", async () => {
  const shop = await openShop();
  const list = (show: "low" | "out" | "all", search: string | null = null) =>
    shop.staff("stock.list", { show, search, cursor: null });
  const { ids } = await addProduct(shop, { sizes: { S: [1800, 0], M: [1800, 3], L: [1800, 9] } });
  const gone = await addProduct(shop, { title: "Old mug", sizes: { "": [900, 0] } });
  await shop.unpublishProduct(gone.id);
  await addProduct(shop, { title: "Voucher", sizes: { "": [2000, null] } });
  const scarf = crypto.randomUUID();
  await shop.publishProduct(
    {},
    { title: "Scarf", variants: [{ id: scarf, options: [], price: pounds(3000) }] },
  );
  expect((await list("low")).items).toMatchObject([
    { variant: scarf, title: "Scarf", free: 0, isCounted: false },
    { variant: ids["S"], title: "Moor jumper", options: { Size: "S" }, free: 0, isCounted: true },
    { variant: ids["M"], free: 3 },
  ]);
  expect((await list("out")).items).toHaveLength(2);
  const names = (await list("all")).items.map(
    ({ title, options }) => `${title} ${options["Size"]}`,
  );
  expect(names.slice(0, 3)).toEqual(["Moor jumper S", "Moor jumper M", "Moor jumper L"]);
  expect((await list("all", "jump l")).items).toMatchObject([{ variant: ids["L"] }]);
});

it("does not leave an unpriced duplicate when copying prices fails", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const copy = crypto.randomUUID();
  await shop.rows(
    "CREATE TRIGGER fail_price BEFORE INSERT ON shop_prices BEGIN SELECT RAISE(ABORT, 'no room'); END",
  );
  await expect(shop.staff("shop.copy_product", { product: jumper.id, copy })).rejects.toThrow(
    /goods\.copied/u,
  );
  await shop.rows("DROP TRIGGER fail_price");
  await shop.staff("shop.copy_product", { product: jumper.id, copy });
  expect(await shop.staff("shop.prices", { products: [copy] })).toMatchObject([
    { price: pounds(1800) },
  ]);
});

it("copies a product as a draft whose variants have a stock of their own", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] }, more: { maker: "Olga" } });
  const copy = crypto.randomUUID();
  await shop.staff("shop.copy_product", { product: jumper.id, copy });
  const { revision } = await shop.during(
    openDraft({ collection: productsCollection, id: copy }, "en-GB"),
  );
  await shop.publishProduct({ id: copy, revision }, {});
  const visitor = browserOf(shop, "asha").visitor;
  const [first, second] = (
    await shop.call(
      "shop.products.list",
      {
        category: null,
        search: null,
        limit: 25,
        cursor: null,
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
  const sent = await shop.staff("orders.send", { id, tracking: "https://post.example/WRONG" });
  const { parcel } = sent;
  await shop.settle();
  await shop.staff("orders.correct_tracking", {
    id,
    parcel,
    tracking: "https://post.example/AB1",
    tellBuyer: true,
  });
  await shop.settle();
  expect(shop.emails.slice(1)).toMatchObject([
    { to: "asha@home.example", text: expect.stringContaining("https://post.example/WRONG") },
    { to: "asha@home.example", text: expect.stringContaining("https://post.example/AB1") },
  ]);

  expect(await toSend()).toBe(0);
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  expect(await toSend()).toBe(1);
  // Staff find the link again, and the buyer doesn't see it before it is true.
  expect(await asha.order(id)).toMatchObject({ status: "paid", parcels: [] });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    parcels: [
      { state: "packed", trackingUrl: "https://post.example/AB1", toldAt: expect.any(Number) },
    ],
  });
  await expect(
    shop.staff("orders.correct_tracking", { id, parcel, tracking: null, tellBuyer: true }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.send", { id, tracking: null });
  expect(await subjects()).toHaveLength(4);
});

it("emails a saved tracking correction without adding another change to its history", async () => {
  const { shop, id } = await sellOne();
  const { parcel } = await shop.staff("orders.send", { id, tracking: "WRONG" });
  await shop.settle();
  const correction = { id, parcel, tracking: "CORRECTED" };
  await shop.staff("orders.correct_tracking", { ...correction, tellBuyer: false });
  await shop.settle();
  const notices = () => shop.emails.filter(({ text }) => text.includes("CORRECTED"));
  expect(notices()).toHaveLength(0);
  await shop.staff("orders.correct_tracking", { ...correction, tellBuyer: true, once: "resend" });
  await shop.settle();
  expect(notices()).toHaveLength(1);
  expect((await shop.staff("orders.get", { order: id })).parcels).toMatchObject([
    { tracking: "CORRECTED", trackingHistory: [{ tracking: "WRONG" }] },
  ]);
});

it("writes to the new address of a buyer who changed theirs, and staff find the order by it", async () => {
  const { shop, id } = await sellOne();
  // A guest placed it, with the address that this account has.
  expect(await shop.opens("asha", null)).toEqual([]);
  const needed = (await shop.opens("asha", "asha@home.example")).map(({ needs }) => needs);
  expect(needed.toSorted()).toEqual(["orders.read", "payments.read"]);
  await shop.changeAddress("asha", "asha@home.example", "asha@work.example");
  const search = "asha@work.example";
  const { items } = await shop.staff("orders.list", { show: "all", search, cursor: null });
  expect(items).toMatchObject([{ id, buyer: { email: "asha@work.example" } }]);
  await shop.staff("orders.send", { id, tracking: "AB1" });
  await shop.settle();
  expect(shop.emails.at(-1)).toMatchObject({
    to: "asha@work.example",
    text: expect.stringContaining("AB1"),
  });
});

it("corrects the buyer and the address until an order is sent", async () => {
  const { shop, id } = await sellOne();
  const { address: found, revision } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(found);
  const address = placeIn(found);
  const right = {
    id,
    revision,
    name: "Asha Varma",
    email: "asha.varma@home.example",
    phone: null,
    address: { ...address, line1: "2 Mill Street" },
  };
  await expect(
    shop.staff("orders.change_buyer", {
      ...right,
      address: { ...address, country: "IE", city: "Dublin", postcode: "D02 X285" },
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    shop.staff("orders.change_buyer", { ...right, address: { ...address, postcode: "" } }),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "address.postcode", message: expect.stringMatching(/\S/u) }],
  });
  await shop.staff("orders.change_buyer", right);
  const { items } = await shop.staff("orders.list", {
    show: "all",
    search: "varma",
    cursor: null,
  });
  expect(items).toMatchObject([{ id, buyer: { email: "asha.varma@home.example" } }]);
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    address: { line1: "2 Mill Street" },
  });

  await shop.staff("orders.send", { id, tracking: null });
  const sent = await shop.staff("orders.get", { order: id });
  await expect(
    shop.staff("orders.change_buyer", { ...right, revision: sent.revision }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  const before = shop.emails.length;
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(shop.emails.slice(before)).toMatchObject([
    { to: "asha.varma@home.example", subject: expect.stringContaining("1001") },
  ]);
});

it("uses the buyer's name again after staff clear the delivery recipient", async () => {
  const { shop, id } = await sellOne();
  const { buyer, address, phone, revision } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(address);
  const details = { id, ...buyer, address: placeIn(address), phone };
  await shop.staff("orders.change_buyer", { ...details, revision, recipient: "Sam Green" });
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  expect(await shop.staff("orders.get", { order: id }, packer)).toMatchObject({
    recipient: null,
    address: null,
  });
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ name: "Sam Green" }]);
  await shop.staff("orders.change_buyer", {
    ...details,
    revision: (await shop.staff("orders.get", { order: id })).revision,
    recipient: null,
    name: "Asha Varma",
  });
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([
    { name: "Asha Varma" },
  ]);
});

it("sends the parcel to the corrected street after a colleague reapplies a stale name edit", async () => {
  const { shop, id } = await sellOne();
  const dev = { staff: { ...mira, id: "dev", name: "Dev" } };
  const get = () => shop.staff("orders.get", { order: id }, dev);
  const { revision, buyer, address, phone } = await get();
  assert.isNotNull(address);
  const original = { id, revision, ...buyer, phone, address: placeIn(address) };
  await shop.staff("orders.change_buyer", {
    ...original,
    address: { ...original.address, line1: "2 Mill Street" },
  });
  await expect(
    shop.staff("orders.change_buyer", { ...original, name: "Asha V." }, dev),
  ).rejects.toMatchObject({ code: "condition" });

  const latest = await get();
  assert.isNotNull(latest.address);
  expect(latest.address.line1).toBe("2 Mill Street");
  await shop.staff(
    "orders.change_buyer",
    {
      id,
      revision: latest.revision,
      ...latest.buyer,
      phone: latest.phone,
      address: placeIn(latest.address),
      name: "Asha V.",
    },
    dev,
  );
  await shop.staff("orders.send", { id, tracking: "FIRST" });
  expect((await get()).parcels[0]?.address?.lines).toEqual(
    expect.arrayContaining(["Asha V.", "2 Mill Street"]),
  );
});

it("keeps a corrected pickup phone number when a stale name edit arrives", async () => {
  const { shop, asha, jumper } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy({ delivery: "collect" });
  const get = () => shop.staff("orders.get", { order: id });
  const { revision, buyer, phone } = await get();
  const details = { id, revision, ...buyer, phone, address: null };
  await shop.staff("orders.change_buyer", { ...details, phone: "07700 900123" });
  await expect(
    shop.staff("orders.change_buyer", { ...details, name: "Asha V." }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await get()).toMatchObject({ buyer, phone: "07700 900123", status: "to_collect" });
});

it("shows staff whose money is on its way, and how many orders there are", async () => {
  const { shop, jumper } = await sellOne();
  const ben = browserOf(shop, "ben");
  await ben.add(jumper.ids["S"] ?? "", 2);
  const { url: paying, bank } = await ben.goToPay({ ...post, name: "Ben Hale" });
  await shop.pay(bank ?? "", { days: 3 });
  await ben.comeBack(paying);
  // Cara leaves at the payment, so she has no number.
  const cara = browserOf(shop, "cara");
  await cara.add(jumper.ids["S"] ?? "");
  await cara.goToPay({ ...post, name: "Cara Lind" });
  const unpaid = await shop.staff("orders.list", { show: "unpaid", search: null, cursor: null });
  expect(unpaid.items).toMatchObject([
    { number: null, status: "started", buyer: { name: "Cara Lind" }, total: pounds(2195) },
    { number: "1002", status: "unpaid", buyer: { name: "Ben Hale" }, total: pounds(3995) },
  ]);
  const [started] = unpaid.items;
  expect(await shop.staff("orders.get", { order: started?.id ?? "" })).toMatchObject({
    status: "started",
    canLeaveOut: "none",
  });
  expect(await shop.staff("orders.waiting", {})).toMatchObject({ toSend: 1, toCollect: 0 });
});

it("cancels an order whose money is still on its way, and gives it back when it comes", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const { url, bank } = await asha.goToPay(post);
  await shop.pay(bank ?? "", { days: 3 });
  const id = await asha.orderAt(await asha.comeBack(url));
  const [jumperLine] = (await shop.staff("orders.get", { order: id })).lines;
  assert.isDefined(jumperLine);
  await expect(
    shop.staff("orders.price_of", {
      id,
      from: "shelf",
      things: [{ line: jumperLine.id, quantity: 1, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.cancel", { id });
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toMatchObject({ stock: 5, toSend: 0 });
  await shop.advance(4 * day);
  expect(await shop.refunds()).toHaveLength(1);
});

it("finds an order by any part of a phone number, however its country is written", async () => {
  const { shop, asha, jumper } = await sellOne();
  const buy = async (phone: string) => {
    await asha.add(jumper.ids["S"] ?? "");
    await asha.buy({ ...post, phone });
  };
  const find = async (search: string) =>
    (await shop.staff("orders.list", { show: "all", search, cursor: null })).items.map(
      ({ number }) => number,
    );
  await buy("+44 7700 900123");
  for (const typed of ["07700 900123", "0044 (0)7700 900123", "7700 90012", "900123", "9001"])
    expect([typed, await find(typed)]).toEqual([typed, ["1002"]]);
  expect(await find("07700 900124")).toEqual([]);
  // The buyer left the country out, and staff read it from the display of their phone.
  await buy("4641234");
  for (const typed of ["+230 464 1234", "+230 4641", "230464123"])
    expect([typed, await find(typed)]).toEqual([typed, ["1003"]]);
});

it("has the order with the typed number first, and finds no phone by letters", async () => {
  const { shop, asha, jumper } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "");
  await asha.buy({ ...post, phone: "07700 100123", email: "anna.brown@home.example" });
  const find = async (search: string) =>
    (await shop.staff("orders.list", { show: "all", search, cursor: null })).items.map(
      ({ number }) => number,
    );
  expect(await find("1001")).toEqual(["1001", "1002"]);
  expect(await find("#1001")).toEqual(["1001"]);
  expect(await find("tel")).toEqual([]);
  expect(await find("%")).toEqual([]);
  expect(await find("anna.br")).toEqual(["1002"]);
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  const list = { show: "all", cursor: null } as const;
  const picked = await shop.staff("orders.list", { ...list, search: "1001" }, packer);
  expect(picked.items.map((row) => row.number)).toEqual(["1001"]);
  const byEmail = await shop.staff("orders.list", { ...list, search: "anna.br" }, packer);
  expect(byEmail.items).toEqual([]);
});

it("limits customer filters to staff who can see the buyer", async () => {
  const { shop, id } = await sellOne();
  const { personId } = await shop.staff("orders.get", { order: id });
  const asked = { show: "all", cursor: null, search: null, where: { person: personId } } as const;
  const editor = { staff: { ...mira, permissions: ["orders.read", "orders.edit"] as const } };
  expect((await shop.staff("orders.list", asked, editor)).items).toMatchObject([{ id }]);
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  await expect(shop.staff("orders.list", asked, packer)).rejects.toMatchObject({ code: "invalid" });
});

it("tells the buyer the number that somebody scanned, and refuses half a link", async () => {
  const { shop, asha, id } = await sellOne();
  await expect(shop.staff("orders.send", { id, tracking: "post.example/AB1" })).rejects.toThrow(
    "paste the whole link",
  );
  await shop.staff("orders.send", { id, tracking: " AB 123 456 GB " });
  await shop.settle();
  expect(shop.emails.at(-1)?.text).toContain("AB 123 456 GB");
  expect(await asha.order(id)).toMatchObject({
    parcels: [{ tracking: "AB 123 456 GB", trackingUrl: null }],
  });
});

it("counts on the first page what the views show, and says why an order can't be sent", async () => {
  const { shop, asha, jumper } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy({ delivery: "collect" });
  expect(await shop.waits()).toEqual([
    { title: "Orders to send", count: 1 },
    { title: "Orders to collect", count: 1 },
  ]);
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toThrow(
    "The buyer collects this order",
  );
});

it("narrows and counts the orders, and shows no amounts to somebody who packs", async () => {
  const { shop, asha, jumper } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.buy(post);
  const list = { show: "all", search: null, cursor: null } as const;
  const where = { amountGBP: { gt: pounds(3000) } };
  expect(await shop.staff("orders.list", { ...list, where, total: true })).toMatchObject({
    items: [{ number: "1002" }],
    total: 1,
  });
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  await expect(shop.staff("orders.list", { ...list, where }, packer)).rejects.toMatchObject({
    code: "invalid",
  });
});

it("writes to the buyer half a minute after a step that somebody can still take back", async () => {
  const { shop, id, subjects } = await sellOne();
  const before = (await subjects()).length;
  const { parcel } = await shop.staff("orders.send", { id, tracking: null, canTakeBack: true });
  await shop.advance(10_000);
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  await shop.advance(60_000);
  expect(await subjects()).toHaveLength(before);
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    parcels: [{ toldAt: null }],
  });

  await shop.staff("orders.send", { id, tracking: "AB2", canTakeBack: true });
  await shop.advance(60_000);
  expect(shop.emails.slice(before)).toMatchObject([
    { to: "asha@home.example", text: expect.stringContaining("AB2") },
  ]);
});

it("tells a buyer when and where to collect their order, and takes it off the list to pack", async () => {
  const { shop, asha, jumper, subjects } = await sellOne();
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy({ delivery: "collect" });
  const waiting = async () =>
    (await shop.staff("orders.list", { show: "to_collect", search: null, cursor: null })).items.map(
      ({ number, status }) => [number, status],
    );
  expect(await waiting()).toEqual([["1002", "to_collect"]]);
  const { parcel } = await shop.staff("orders.ready", { id });
  await expect(shop.staff("orders.ready", { id })).rejects.toMatchObject({ code: "condition" });
  expect(await waiting()).toEqual([["1002", "ready"]]);
  expect((await subjects()).slice(2)).toEqual(["asha@home.example: Your order 1002 is ready"]);
  expect(shop.emails.at(-1)?.text).toContain("Collect it in Hebden\nTwo to three days.");
  // The site only knows that it is paid.
  expect(await asha.order(id)).toMatchObject({ status: "paid" });

  await shop.staff("orders.collected", { id });
  const stepBack = (from: "collected" | "ready") =>
    shop.staff("orders.step_back", { id, parcel, from });
  await stepBack("collected");
  // A second click on the same button doesn't go back one step more.
  await expect(stepBack("collected")).rejects.toMatchObject({ code: "condition" });
  expect(await waiting()).toEqual([["1002", "ready"]]);
  await stepBack("ready");
  expect(await waiting()).toEqual([["1002", "to_collect"]]);
});

it("tells staff at the order that the bank refused to give its money back", async () => {
  const { shop, id } = await sellOne();
  await shop.bankAnswersRefunds("refused");
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  const order = () => shop.staff("orders.get", { order: id });
  const refused = await order();
  expect(refused).toMatchObject({
    status: "cancelled",
    refunded: pounds(2195),
    isBack: false,
    refundProblems: [expect.stringContaining("£21.95")],
  });
  expect(refused.refundProblems[0]).toMatch(/again|retry/iu);
  // Whoever packs sees no money, and still has to know that some goes back.
  const packer = {
    ...mira,
    permissions: ["orders.fulfil", "orders.read"] satisfies Permission[],
  };
  const { refundProblems } = await shop.staff("orders.get", { order: id }, { staff: packer });
  expect(refundProblems).toEqual([expect.stringMatching(/money|refund/iu)]);
  expect(refundProblems[0]).not.toMatch(/£|21[.,]?95/u);
  expect(await shop.refunds()).toEqual([]);
  await shop.bankAnswersRefunds("done");
  await shop.advance(aWhile * 2);
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 2195 }]);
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
  const [line] = (await shop.staff("orders.get", { order: second })).lines;
  await shop.staff("orders.take_back", {
    id: second,
    once: "one-is-torn",
    from: "shelf",
    things: [{ line: line?.id ?? "", quantity: 1, restock: false }],
  });
  expect(await shop.staff("orders.slips", { orders: [second, id] })).toMatchObject([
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

it("counts actual receipts and refunds but excludes cancelled and returned products", async () => {
  const { shop, jumper, asha } = await sellOne();
  const { ids } = await addProduct(shop, { title: "Scarf", sizes: { "": [3000, 9] } });
  await asha.add(ids[""] ?? "", 3);
  await asha.add(jumper.ids["S"] ?? "");
  // The two lines share a pound off, so a third of the scarves isn't a whole number of pence.
  await addCode(shop, { code: "POUND", takes: { amount: pounds(100) } });
  await asha.useCode("POUND");
  const second = await asha.buy(post);
  await asha.add(jumper.ids["S"] ?? "");
  await shop.staff("orders.cancel", { id: await asha.buy(post) });
  const [scarves] = (await shop.staff("orders.get", { order: second })).lines;
  await shop.staff("orders.take_back_and_refund", {
    id: second,
    once: "one",
    from: "shelf",
    things: [{ line: scarves?.id ?? "", quantity: 1, restock: true }],
    amount: pounds(3000),
  });
  await shop.settle();
  const until = shop.now() + 1;
  expect(await shop.staff("shop.sales", { from: until - day, until })).toMatchObject({
    orders: 3,
    // Delivery is free for the second one.
    total: pounds(15_090),
    delivery: pounds(395),
    refunded: pounds(5195),
    retained: pounds(9895),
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
  const nothing = { orders: 0, total: pounds(0) };
  const today = until - (until % day);
  const steps = [today - day, today, today + day];
  expect(await shop.staff("shop.sales_over_time", { steps, until: today + 2 * day })).toMatchObject(
    [nothing, { orders: 3, total: pounds(15_090), refunded: pounds(5195) }, nothing],
  );
});

it("rereads just the chosen order when another order joins Sent", async () => {
  const { shop, asha, id, jumper } = await sellOne();
  await shop.staff("orders.send", { id, tracking: "AB1" });
  const list = { show: "sent", search: null, cursor: null, total: true } as const;
  const before = await shop.staff("orders.list", list);
  await asha.add(jumper.ids["S"] ?? "");
  const next = await asha.buy(post);
  await shop.staff("orders.send", { id: next, tracking: "AB2" });
  const after = await shop.staff("orders.list", list);
  expect(after.total).toBe(2);
  expect(after.seen).not.toBe(before.seen);
  const selected = await shop.staff("orders.list", { ...list, ids: [id] });
  expect(selected).toMatchObject({ items: [{ id }], total: 1, seen: before.seen });
});

it.each(["correcting tracking", "undoing and resending a parcel"])(
  "requires review after %s even if the order still looks sent",
  async (change) => {
    const { shop, id, asha } = await sellOne();
    const send = () => shop.staff("orders.send", { id, tracking: "AB1" });
    const { parcel } = await send();
    const sent = () =>
      shop.staff("orders.list", { show: "sent", search: null, cursor: null, total: true });
    const before = await sent();
    const [chosen] = before.items;
    if (!chosen) throw new Error("Missing sent order");
    if (change === "correcting tracking")
      await shop.staff("orders.correct_tracking", {
        id,
        parcel,
        tracking: "AB2",
        tellBuyer: false,
      });
    else {
      await shop.staff("orders.step_back", { id, parcel, from: "sent" });
      await send();
    }
    const after = await sent();
    expect(after.seen).not.toBe(before.seen);
    await expect(
      shop.staff("orders.mark_delivered", { id, revision: chosen.revision }),
    ).rejects.toMatchObject({ code: "condition" });
    expect(await asha.order(id)).toMatchObject({ status: "sent", parcels: [{ state: "sent" }] });
  },
);
