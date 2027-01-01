import { epochMillis } from "@repo/definition/time";
import { assert, expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { clothingShop } from "../revised-order.ts";
import { mira, openShop, pounds, type Shop } from "../site.ts";

async function outfit() {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, {
    title: "Oxford shirt",
    sizes: { M: [3000, 1], L: [3600, 1] },
  });
  const belts = await addProduct(shop, { title: "Leather belt", sizes: { Brown: [1200, 1] } });
  const medium = shirts.ids["M"]!;
  const large = shirts.ids["L"]!;
  const belt = belts.ids["Brown"]!;
  const buyer = browserOf(shop, "sophie");
  await buyer.add(medium);
  const id = await buyer.buy({ delivery: "post" });
  const get = () => shop.staff("orders.get", { order: id });
  const { revision, lines } = await get();
  const shirt = lines.find((line) => line.variant === medium);
  assert.isDefined(shirt);
  const edit = {
    id,
    revision,
    changes: [{ line: shirt.id, variant: large, quantity: 1 }],
    additions: [{ variant: belt, quantity: 1 }],
  };
  const review = () => shop.staff("orders.review_edit", edit);
  return { shop, buyer, get, edit, review, medium, large, belt };
}

it("quotes a larger shirt and a belt together without committing either", async () => {
  const { review, get, medium, large, belt } = await outfit();
  expect(await review()).toMatchObject({
    before: { total: 3395, delivery: 395 },
    after: { total: 5195, delivery: 395, items: [{ variant: large }, { variant: belt }] },
    difference: 1800,
    due: 1800,
    credit: 0,
  });
  expect((await get()).lines).toMatchObject([{ variant: medium }]);
});

async function proposed(atTime?: number) {
  const order = await outfit();
  const { shop, edit, buyer, review } = order;
  if (atTime !== undefined) shop.elapse(atTime - shop.now());
  const { reviewed } = await review();
  const send = () =>
    shop.staff("orders.submit_edit", { ...edit, reviewed, action: { kind: "send", minutes: 15 } });
  const { proposal, until, at } = await send();
  await shop.settle();
  const receipt = await shop.staff("orders.one", { id: edit.id });
  assert.isNotNull(receipt);
  const { url } = receipt;
  const link = new URL(url).pathname.split("/").at(-1)!;
  const respond = (decision: "accept" | "decline") =>
    shop.call("shop.orders.respond", { link, proposal, decision }, { visitor: buyer.visitor });
  return { ...order, proposal, until, at, send, url, link, respond };
}

it("shows which 01:05 ends a fifteen-minute hold when London clocks go back", async () => {
  const { shop, buyer, url, at, until, respond } = await proposed(
    epochMillis("2027-10-31T00:50:00Z"),
  );
  expect(until - at).toBe(900000);
  const page = await buyer.get(url);
  expect(page.text).toContain("01:05");
  expect(page.text).toContain("UTC+00:00");
  shop.elapse(until - shop.now());
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
});

it("holds the last belt as well as the new size until the buyer accepts once", async () => {
  const { shop, buyer, edit, get, medium, large, belt, until, at, proposal, url, respond } =
    await proposed();
  expect(until - at).toBe(900000);
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({
    free: 0,
    promised: 1,
    held: 0,
  });
  expect(await shop.staff("stock.item", { item: large })).toMatchObject({
    free: 1,
    promised: 0,
    held: 1,
  });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({
    free: 1,
    promised: 0,
    held: 1,
  });
  expect(await get()).toMatchObject({ revision: edit.revision, total: { $money: [3395, "GBP"] } });
  expect(shop.emails.at(-1)?.text).toContain("Review");
  const page = await buyer.get(url);
  expect(page.text).toContain("Leather belt");
  expect(page.text).toContain("Stock held until");
  expect(page.text).toContain("£18.00");
  expect((await buyer.send(url + "/edit", { proposal, decision: "accept" })).status).toBe(303);
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  expect(await get()).toMatchObject({
    lines: [{ variant: large }, { variant: belt }],
    funding: { due: { $money: [1800, "GBP"] } },
  });
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({ free: 1, promised: 0 });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({
    free: 0,
    promised: 1,
    held: 0,
  });
  expect((await shop.staff("orders.revisions", { id: edit.id })).proposals).toMatchObject([
    { status: "accepted", buyer: true, decidedBy: null },
  ]);
  const payment = (await buyer.order(edit.id))?.toPay;
  assert.isOk(payment);
  const { bank } = await buyer.agree(payment.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(payment.url);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3395 }, { minorUnits: 1800 }]);
});

it("records the clerk's direct agreement without sending a proposal", async () => {
  const { edit, review, shop, get } = await outfit();
  const { reviewed } = await review();
  const input = { ...edit, reviewed, action: { kind: "confirm", buyerApproved: true } } as const;
  expect(await shop.staff("orders.submit_edit", input)).toMatchObject({
    status: "accepted",
    buyer: false,
    decidedBy: "Mira",
  });
  await expect(shop.staff("orders.submit_edit", input)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await get()).toMatchObject({ funding: { due: { $money: [1800, "GBP"] } } });
});

it.each(["expired", "declined", "withdrawn"] as const)(
  "keeps the shirt and releases only extra stock when the proposal is %s",
  async (status) => {
    const { shop, edit, get, respond, medium, belt, proposal, buyer, until } = await proposed();
    if (status === "expired") shop.elapse(until - shop.now());
    else if (status === "declined") await respond("decline");
    else
      await shop.staff("orders.decide_edit", {
        id: edit.id,
        proposal,
        action: { kind: "withdraw" },
      });
    await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
    expect((await buyer.order(edit.id))?.edit?.status).toBe(status);
    expect(await shop.staff("stock.item", { item: belt })).toMatchObject({
      free: 1,
      promised: 0,
      held: 0,
    });
    expect(await shop.staff("stock.item", { item: medium })).toMatchObject({
      free: 0,
      promised: 1,
      held: 0,
    });
    expect((await get()).revision).toBe(edit.revision);
  },
);

it("restores both the paid shirt commitment and the unexpired belt hold", async () => {
  const { shop, medium, belt, respond } = await proposed();
  const restore = await shop.backUp();
  await respond("decline");
  await restore();
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({ free: 0, promised: 1 });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({ free: 1, held: 1 });
  await respond("accept");
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({ free: 1, promised: 0 });
});

it("invalidates a sent offer when staff ship the original shirt", async () => {
  const { shop, edit, belt, respond, get } = await proposed();
  await shop.staff("orders.send", { id: edit.id, tracking: "SHIRT" });
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
  expect(await get()).toMatchObject({ status: "sent", parcels: [{ tracking: "SHIRT" }] });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({ free: 1, held: 0 });
  expect((await shop.staff("orders.revisions", { id: edit.id })).proposals).toMatchObject([
    { status: "stale" },
  ]);
});

it("stops another buyer checking out the belt until the deadline and rejects a late acceptance", async () => {
  const { shop, belt, until, respond } = await proposed();
  const other = browserOf(shop, "jamie");
  await other.add(belt);
  expect(await other.cart()).toMatchObject({ total: pounds(0) });
  expect((await other.get(await other.checkout())).text).toContain("Nothing is left to order");
  shop.elapse(until - shop.now());
  expect(await other.cart()).toMatchObject({ total: pounds(1200) });
  await other.buy({ delivery: "post" });
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({
    free: 0,
    promised: 1,
    held: 0,
  });
});

it("requires the current private link and keeps a pending offer bound to its own decision", async () => {
  const { shop, buyer, respond, edit, proposal, get } = await proposed();
  await expect(shop.staff("stock.release", { id: proposal })).rejects.toMatchObject({
    code: "not_found",
  });
  await shop.staff("orders.new_link", { id: edit.id });
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
  expect((await buyer.order(edit.id))?.edit).not.toHaveProperty("by");
  const action = { kind: "confirm", buyerApproved: true } as const;
  const staff = { ...mira, permissions: ["orders.edit"] as const };
  await expect(
    shop.staff("orders.decide_edit", { id: edit.id, proposal, action }, { staff }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await shop.staff("orders.decide_edit", { id: edit.id, proposal, action })).toMatchObject({
    status: "accepted",
    decidedBy: "Mira",
    buyer: false,
  });
  expect(await get()).toMatchObject({ funding: { due: pounds(1800) } });
});

it("credits a removed line and fewer discounted units while keeping the agreed delivery and the original tax calculation", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { title: "Shirt", sizes: { M: [3000, 4] } });
  const belts = await addProduct(shop, { title: "Belt", sizes: { Brown: [1200, 1] } });
  const shirt = shirts.ids["M"]!;
  const belt = belts.ids["Brown"]!;
  await addCode(shop, { code: "TEN", takes: { percent: 10 } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirt, 2);
  await buyer.add(belt);
  await buyer.useCode("TEN");
  const id = await buyer.buy({ delivery: "post" });
  const original = await shop.staff("taxes.of_order", { order: id });
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const edit = {
    id,
    revision,
    additions: [],
    changes: lines.map((line) => ({
      line: line.id,
      variant: line.variant,
      quantity: line.variant === shirt ? 1 : 0,
    })),
  };
  const quote = await shop.staff("orders.review_edit", edit);
  expect(quote).toMatchObject({
    before: { total: 6875, discount: 720, tax: 1146 },
    after: { total: 3095, discount: 300, tax: 516, delivery: 395 },
    difference: -3780,
    credit: 3780,
    due: 0,
  });
  const input = {
    ...edit,
    reviewed: quote.reviewed,
    action: { kind: "send", minutes: 30 },
  } as const;
  const pending = await shop.staff("orders.submit_edit", input);
  await expect(shop.staff("orders.submit_edit", input)).rejects.toMatchObject({
    code: "condition",
  });
  const link = new URL((await buyer.order(id))!.url).pathname.split("/").at(-1)!;
  await shop.call(
    "shop.orders.respond",
    { link, proposal: pending.proposal, decision: "accept" },
    { visitor: buyer.visitor },
  );
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({
    total: pounds(3095),
    credit: pounds(3780),
    tax: pounds(516),
    lines: [{ title: "Shirt", quantity: 1 }],
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toEqual(original);
  expect(
    await shop.staff("taxes.of_order", { order: id, calculation: quote.reviewed }),
  ).toMatchObject({
    lines: [
      { value: 2700, taxes: [{ amount: 450 }] },
      { kind: "delivery", value: 395 },
    ],
  });
  expect(await shop.staff("stock.item", { item: belt })).toMatchObject({ free: 1, promised: 0 });
  expect(await shop.staff("stock.item", { item: shirt })).toMatchObject({ free: 3, promised: 1 });
  const docs = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(docs).toMatchObject([
    { kind: "invoice", gross: pounds(6875) },
    { kind: "credit_note", gross: pounds(6480) },
    { kind: "invoice", gross: pounds(2700) },
  ]);
  const [receipt] = (await shop.staff("orders.funding", { id })).payments;
  assert.isDefined(receipt);
  const payment = receipt.id;
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    once: "return-credit",
    left,
    seen,
    keep: true,
    amount: pounds(3780),
  });
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({ credit: pounds(0), refunded: pounds(3780) });
});

it("does not carry an approval over to a later proposal", async () => {
  const { shop, edit, respond, proposal, send } = await proposed();
  await shop.staff("orders.decide_edit", { id: edit.id, proposal, action: { kind: "withdraw" } });
  const second = await send();
  expect(second.proposal).not.toBe(proposal);
  await expect(respond("accept")).rejects.toMatchObject({ code: "condition" });
  expect((await shop.staff("orders.revisions", { id: edit.id })).proposals).toMatchObject([
    { status: "pending" },
    { status: "withdrawn" },
  ]);
});

it("edits the rest of a split order without reopening or repricing shipped goods", async () => {
  const { shop, place, shirts, large } = await clothingShop();
  const { id, sent, get, change } = await place("sophie");
  const { parcels } = await get();
  await shirts.changePrices({ M: 5400 });
  const edit = {
    id,
    revision: change.revision,
    changes: [{ line: change.line, variant: large, quantity: 1 }],
    additions: [{ variant: shirts.ids["L"]!, quantity: 1 }],
  };
  await expect(
    shop.staff("orders.review_edit", {
      ...edit,
      changes: [{ line: sent.id, variant: sent.variant, quantity: 0 }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  const quote = await shop.staff("orders.review_edit", edit);
  expect(quote).toMatchObject({
    before: { total: 12000 },
    after: { total: 15000, tax: 2500 },
    due: 3000,
  });
  await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed: quote.reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  const latest = await get();
  expect(latest.parcels).toEqual(parcels);
  expect(latest.lines.find((line) => line.id === sent.id)).toMatchObject({
    price: pounds(3000),
    quantity: 2,
    withBuyer: 2,
    toSend: 0,
  });
  expect(latest.funding?.due).toEqual(pounds(3000));
});

it("collects the revised whole cash amount and keeps the delivery fee", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 100 });
  const { ids } = await addProduct(shop, { sizes: { M: [3020, 3] } });
  const variant = ids["M"]!;
  const buyer = browserOf(shop, "asha");
  await buyer.add(variant);
  const id = await buyer.orderWithCash();
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  const edit = {
    id,
    revision,
    changes: [{ line: lines[0]!.id, variant, quantity: 2 }],
    additions: [],
  };
  const quote = await shop.staff("orders.review_edit", edit);
  expect(quote).toMatchObject({
    before: { total: 3500 },
    after: { total: 6500, delivery: 395, fee: 100 },
    due: 6500,
  });
  await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed: quote.reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  await shop.staff("orders.send", { id, tracking: "SHIRTS" });
  expect((await buyer.order(id))?.parcels).toMatchObject([{ due: pounds(6500) }]);
});

it("commits both holds when adding another line of the first variant and increasing the second", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { M: [1200, 2], L: [1500, 2] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(ids["M"]!);
  await buyer.add(ids["L"]!);
  const id = await buyer.buy({ delivery: "post" });
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  const [first, second] = lines;
  assert.isDefined(first);
  assert.isDefined(second);
  const edit = {
    id,
    revision,
    changes: [{ line: second.id, variant: second.variant, quantity: 2 }],
    additions: [{ variant: first.variant, quantity: 1 }],
  };
  const { reviewed } = await shop.staff("orders.review_edit", edit);
  const { proposal } = await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed,
    action: { kind: "send", minutes: 15 },
  });
  for (const item of [first.variant, second.variant])
    expect(await shop.staff("stock.item", { item })).toMatchObject({ held: 1, promised: 1 });
  await shop.staff("orders.decide_edit", {
    id,
    proposal,
    action: { kind: "confirm", buyerApproved: true },
  });
  for (const item of [first.variant, second.variant])
    expect(await shop.staff("stock.item", { item })).toMatchObject({ held: 0, promised: 2 });
});

it("allows fewer of an unpublished shirt at the agreed price but refuses more or a replacement", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { M: [3000, 3], L: [3600, 2] } });
  const medium = shirt.ids["M"]!;
  const buyer = browserOf(shop, "asha");
  await buyer.add(medium, 2);
  const id = await buyer.buy({ delivery: "post" });
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  await shop.unpublishProduct(shirt.id);
  const edit = (quantity: number, variant = medium) => ({
    id,
    revision,
    changes: [{ line: lines[0]!.id, variant, quantity }],
    additions: [],
  });
  for (const input of [edit(3), edit(1, shirt.ids["L"]!)])
    await expect(shop.staff("orders.review_edit", input)).rejects.toMatchObject({
      code: "invalid",
    });
  const { reviewed } = await shop.staff("orders.review_edit", edit(1));
  await shop.staff("orders.submit_edit", {
    ...edit(1),
    reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  expect(await buyer.order(id)).toMatchObject({
    lines: [{ quantity: 1 }],
    total: pounds(3395),
    credit: pounds(3000),
  });
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({ promised: 1, free: 2 });
});

async function offerBook(shop: Shop) {
  const { id: product } = await shop.publishProduct(
    {},
    {
      title: "Moor tales",
      variants: [{ id: "paper", price: pounds(3000), taxClass: "books" }],
    },
  );
  await shop.staff("stock.count", {
    once: "books",
    changes: [{ product, variant: "paper", revision: 0, from: 0, to: 2 }],
  });
}

it("apportions delivery and cash fee tax across the revised goods before dispatch", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 205 });
  const { ids } = await addProduct(shop, { sizes: { M: [3000, 2] } });
  await offerBook(shop);
  const buyer = browserOf(shop, "asha");
  await buyer.add(ids["M"]!);
  const id = await buyer.orderWithCash();
  const other = browserOf(shop, "jamie");
  await other.add(ids["M"]!);
  await other.add("paper");
  const fresh = await other.orderWithCash();
  expect(await shop.staff("orders.get", { order: fresh })).toMatchObject({ tax: pounds(550) });
  const { revision } = await shop.staff("orders.get", { order: id });
  const edit = { id, revision, changes: [], additions: [{ variant: "paper", quantity: 1 }] };
  const quote = await shop.staff("orders.review_edit", edit);
  expect(quote).toMatchObject({
    before: { total: 3600, tax: 600 },
    after: { total: 6600, tax: 550, delivery: 395, fee: 205 },
  });
  await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed: quote.reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({ total: pounds(6600), tax: pounds(550) });
  const charges = [
    { kind: "delivery", value: 395, taxes: [{ amount: 33 }, { amount: 0 }] },
    { kind: "fee", value: 205, taxes: [{ amount: 17 }, { amount: 0 }] },
  ];
  expect(
    await shop.staff("taxes.of_order", { order: id, calculation: quote.reviewed }),
  ).toMatchObject({
    lines: [{}, {}, ...charges],
  });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(3600), net: pounds(3000) },
    { kind: "credit_note", gross: pounds(600), net: pounds(500) },
    { kind: "invoice", gross: pounds(3600), net: pounds(3550) },
  ]);
  await shop.staff("orders.send", { id, tracking: "BOOK" });
  expect((await buyer.order(id))?.parcels).toMatchObject([{ due: pounds(6600) }]);
});

it("preserves tax on the delivery and fee already sent with the first parcel", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 205 });
  await offerBook(shop);
  const { ids } = await addProduct(shop, { sizes: { M: [3000, 1], L: [3000, 1] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(ids["M"]!);
  await buyer.add(ids["L"]!);
  const id = await buyer.orderWithCash();
  const get = () => shop.staff("orders.get", { order: id });
  const { lines } = await get();
  await shop.staff("orders.send", {
    id,
    items: [{ line: lines[0]!.id, quantity: 1 }],
    tracking: "FIRST",
  });
  await shop.settle();
  const { revision, parcels } = await get();
  const edit = { id, revision, changes: [], additions: [{ variant: "paper", quantity: 1 }] };
  const quote = await shop.staff("orders.review_edit", edit);
  expect(quote.after).toMatchObject({ total: 9600, tax: 1100 });
  await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed: quote.reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  await shop.settle();
  expect((await get()).parcels).toEqual(parcels);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(6600), net: pounds(5500) },
    { kind: "invoice", gross: pounds(3000), net: pounds(3000) },
  ]);
});
