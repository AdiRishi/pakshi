import { expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { brokenRules } from "../order-rules.ts";
import { day, openShop, pounds } from "../site.ts";

/** Asha has bought two jumpers and a scarf, of which there are so many. */
async function sellThree(jumpers = 9) {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, jumpers] } });
  const scarf = await addProduct(shop, { title: "Scarf", sizes: { "": [3000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 2);
  await shop.advance(1);
  await asha.add(scarf.ids[""] ?? "");
  const id = await asha.buy({ delivery: "post" });
  const order = () => shop.staff("orders.get", { order: id });
  const [jumpersOf, scarfOf] = (await order()).lines.map((line) => line.id);
  const stock = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"] ?? "");
  return { shop, asha, id, order, jumper, stock, jumpers: jumpersOf ?? "", scarf: scarfOf ?? "" };
}

it("charges postage once and gives the buyer a tracking number for each parcel", async () => {
  const { shop, asha, id, order, jumpers, scarf } = await sellThree();
  const waiting = async () =>
    (await shop.staff("orders.list", { show: "to_send", search: null, cursor: null })).items;
  await shop.staff("orders.slips", { orders: [id] });
  const items = [{ line: jumpers, quantity: 1 }];
  await shop.staff("orders.send", { id, items, tracking: "AB1" });
  await shop.settle();
  expect(await waiting()).toMatchObject([{ number: "1001", status: "part_sent" }]);
  expect(shop.emails.at(-1)?.text?.replaceAll(/\s+/gu, " ")).toMatch(
    /Moor jumper S .*AB1 This comes in another parcel: Moor jumper S .*Scarf/u,
  );
  expect(await asha.order(id)).toMatchObject({
    status: "part_sent",
    lines: [{ quantity: 2, sent: 1 }, { sent: 0 }],
    parcels: [{ number: 1, tracking: "AB1", things: [{ line: jumpers, quantity: 1 }] }],
  });
  const page = async () => (await asha.get((await asha.order(id))?.url ?? "")).text;
  expect(await page()).toMatch(
    /A part of your order is on its way .*Parcel 1 .*Moor jumper, S .*AB1 .*another parcel: Moor jumper, S Scarf/u,
  );
  // The rest hasn't left, however long ago the first one was.
  await shop.advance(40 * day);
  expect(await page()).toContain("AB1");

  await shop.staff("orders.send", { id, tracking: "AB2" });
  await shop.settle();
  expect(await waiting()).toEqual([]);
  expect(shop.emails.at(-1)?.text).toContain("AB2");
  expect(shop.emails.at(-1)?.text).not.toContain("another parcel");
  expect(await page()).toMatch(/Parcel 2 .*Moor jumper, S Scarf .*AB2 .*Parcel 1 .*AB1/u);
  const parcels = [
    { number: 1, tracking: "AB1", things: [{ line: jumpers, quantity: 1 }] },
    {
      number: 2,
      tracking: "AB2",
      things: [
        { line: jumpers, quantity: 1 },
        { line: scarf, quantity: 1 },
      ],
    },
  ];
  expect(await asha.order(id)).toMatchObject({
    status: "sent",
    delivery: pounds(395),
    total: pounds(5395),
    parcels,
  });
  await shop.advance(31 * day);
  expect(await page()).not.toMatch(/AB1|AB2|Leeds/u);
  expect(await asha.order(id)).toMatchObject({ receipts: [], documents: [] });
  expect(await order()).toMatchObject({ status: "sent", paid: pounds(5395), parcels });
});

it("leaves what isn't there for a later parcel", async () => {
  const { shop, id, order, jumper, scarf } = await sellThree(2);
  const slips = (only?: { readonly items: readonly { line: string; quantity: number }[] }) =>
    shop.staff("orders.slips", { orders: [id], ...(only && { only }) });
  expect(await slips({ items: [{ line: scarf, quantity: 1 }] })).toMatchObject([
    { things: [{ title: "Scarf" }], later: [{ title: "Moor jumper", quantity: 2 }] },
  ]);
  await shop.staff("stock.take_out", {
    once: "torn",
    reason: "damaged",
    things: [{ variant: jumper.ids["S"] ?? "", units: 2 }],
  });
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([
    { things: [{ title: "Scarf" }], later: [{ title: "Moor jumper", quantity: 2 }] },
  ]);
  await shop.staff("orders.send", { id, tracking: null });
  expect(await order()).toMatchObject({
    status: "part_sent",
    missing: 2,
    parcels: [{ things: [{ line: scarf, quantity: 1 }] }],
  });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toThrow(
    "Nothing of this order is there",
  );
  expect(await slips()).toMatchObject([{ things: [], later: [{ quantity: 2 }] }]);
  const { items } = await shop.staff("orders.list", {
    show: "to_send",
    search: null,
    cursor: null,
  });
  expect(items[0]?.things).toMatchObject([{ title: "Moor jumper", quantity: 2 }]);
});

it("puts back only what hasn't left when an order in parts is cancelled", async () => {
  const { shop, asha, id, jumpers, stock } = await sellThree();
  await shop.staff("orders.send", { id, items: [{ line: jumpers, quantity: 1 }], tracking: null });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await stock()).toEqual({ stock: 8, held: 0, toSend: 0 });
  expect(shop.events.find(({ name }) => name === "order.cancelled")).toMatchObject({
    name: "order.cancelled",
    event: { order: { lines: [{ cancelled: 1, sent: 1 }, { cancelled: 1 }] } },
  });
  expect(await asha.order(id)).toMatchObject({
    status: "cancelled",
    lines: [{ cancelled: 1, sent: 1 }, { cancelled: 1 }],
  });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 5395 }]);
  // The one that left comes back a week later.
  const things = [{ line: jumpers, quantity: 1, restock: true }];
  await shop.advance(7 * day);
  await shop.staff("orders.take_back", { id, once: "late", from: "buyer", things });
  expect(await stock()).toMatchObject({ stock: 9 });
  expect(await brokenRules(shop)).toEqual({});
});

it("leaves out what can't be sent after a part has left, and calls the order sent then", async () => {
  const { shop, id, order, jumpers, scarf } = await sellThree();
  await shop.staff("orders.send", { id, items: [{ line: jumpers, quantity: 2 }], tracking: null });
  const things = [{ line: scarf, quantity: 1, restock: false }];
  const wanted = { id, once: "torn", from: "shelf", things, amount: pounds(3000) } as const;
  await shop.staff("orders.take_back_and_refund", wanted);
  expect(await order()).toMatchObject({
    status: "sent",
    lines: [{ withBuyer: 2 }, { cancelled: 1, toSend: 0 }],
    returns: [{ neverLeft: true, amount: pounds(3000) }],
  });
});

it("tells the second of two people who send some of the same thing at the same time", async () => {
  const { shop, id, order, jumpers } = await sellThree();
  // Both have seen two of them.
  const items = [{ line: jumpers, quantity: 1, of: 2 }];
  const send = () =>
    shop.staff("orders.send", { id, items, once: crypto.randomUUID(), tracking: null });
  const ends = await Promise.allSettled([send(), send()]);
  expect(ends.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect((await order()).parcels).toHaveLength(1);
  expect(await brokenRules(shop)).toEqual({});
});

it("takes one of two parcels back, and not once something of it came back", async () => {
  const { shop, id, order, jumpers, scarf } = await sellThree();
  const send = async (line: string, quantity: number) =>
    (await shop.staff("orders.send", { id, items: [{ line, quantity }], tracking: line })).parcel;
  const first = await send(jumpers, 2);
  const second = await send(scarf, 1);
  await shop.staff("orders.step_back", { id, parcel: second, from: "sent" });
  expect(await order()).toMatchObject({
    status: "part_sent",
    parcels: [{ state: "sent" }, { state: "packed", tracking: scarf, things: [] }],
  });
  const things = [{ line: jumpers, quantity: 1, restock: true }];
  await shop.staff("orders.take_back", { id, once: "one", from: "buyer", things });
  await expect(shop.staff("orders.step_back", { id, parcel: first, from: "sent" })).rejects.toThrow(
    "came back already",
  );
});

it("says which line is wrong, and how many are left", async () => {
  const { shop, id, jumper, jumpers } = await sellThree();
  const send = (line: string, quantity: number) =>
    shop.staff("orders.send", { id, items: [{ line, quantity }], tracking: null });
  await expect(send(jumper.ids["S"] ?? "", 1)).rejects.toThrow("not the ID of a variant");
  await expect(send(jumpers, 3)).rejects.toThrow("Only 2 of Moor jumper, S can still be sent");
});

it("names a parcel for a single time, and never says that something left which didn't", async () => {
  const { shop, id, order, jumpers, scarf } = await sellThree();
  const send = (line: string) =>
    shop.staff("orders.send", {
      id,
      items: [{ line, quantity: 1 }],
      once: "shipment 7",
      tracking: null,
    });
  const { parcel } = await send(jumpers);
  await send(jumpers);
  expect((await order()).parcels).toHaveLength(1);
  await expect(send(scarf)).rejects.toThrow("The name shipment 7 was used before");
  await expect(
    shop.staff("orders.send", { id, once: "shipment 7", tracking: null }),
  ).rejects.toThrow("The name shipment 7 was used before");

  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  await send(jumpers);
  expect(await order()).toMatchObject({
    status: "part_sent",
    parcels: [{ state: "sent", things: [{ line: jumpers, quantity: 1 }] }],
  });
});

/** All of it has left in one parcel, and the courier says something about it. */
async function sendAll() {
  const sold = await sellThree();
  const { shop, id } = sold;
  await shop.staff("orders.send", { id, once: "shipment 7", tracking: "AB1" });
  const report = (state: "delivered" | "refused" | "back" | "lost", torn = 0) =>
    shop.staff("orders.report", {
      id,
      parcel: null,
      state,
      ...(state === "back" && {
        unfit: torn > 0 ? [{ line: sold.jumpers, quantity: torn }] : [],
      }),
    });
  const waiting = async () =>
    (await shop.staff("orders.list", { show: "to_send", search: null, cursor: null })).items.length;
  return { ...sold, report, waiting };
}

it("sends a parcel again that came back, with a new piece for a torn one", async () => {
  const { shop, asha, id, order, stock, report, waiting } = await sendAll();
  await report("refused");
  expect((await order()).status).toBe("sent");
  await report("back", 1);
  expect(await order()).toMatchObject({
    status: "not_delivered",
    lines: [{ stranded: 2, toSend: 0, withBuyer: 0 }, { stranded: 1 }],
  });
  // Nobody sends it again by habit, and the stock waits for the decision.
  expect(await waiting()).toBe(0);
  expect(await stock()).toMatchObject({ stock: 7 });

  await shop.staff("orders.send_again", { id, parcel: 1 });
  expect(await waiting()).toBe(1);
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 2 });
  await expect(
    shop.staff("orders.send", { id, once: "shipment 7", tracking: "AB1" }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.send", { id, once: "shipment 8", tracking: "AB2" });
  await shop.staff("orders.report", { id, parcel: 2, state: "delivered" });
  expect(await asha.order(id)).toMatchObject({
    status: "delivered",
    parcels: [
      { number: 2, state: "delivered" },
      { number: 1, state: "back", isUndecided: false },
    ],
  });
  expect(await brokenRules(shop)).toEqual({});
});

it("says on the page of the order what became of each parcel, and promises no money", async () => {
  const { shop, asha, id, jumpers, scarf } = await sellThree();
  const url = async () => (await asha.order(id))?.url ?? "";
  const page = async () => (await asha.get(await url())).text;
  const report = (parcel: number, state: "delivered" | "refused" | "lost") =>
    shop.staff("orders.report", { id, parcel, state });
  const link = "https://post.example/AB1";
  await shop.staff("orders.send", { id, tracking: link });
  const why = "We know about it and will get in touch with you.";
  await report(1, "refused");
  expect(await page()).toContain(why);
  expect((await asha.get(await url())).html).toContain(link);
  await report(1, "lost");
  const lost = await page();
  expect(lost).toMatch(/Lost .*Delivery refused .*Dispatched/u);
  expect((await asha.get(await url())).html).not.toContain(link);
  await shop.staff("orders.send_again", { id, parcel: 1 });
  expect(await page()).toContain("We're sending your order again");

  // The new one counts, and the old one stands below it.
  await shop.staff("orders.send", { id, items: [{ line: jumpers, quantity: 2 }], tracking: "AB2" });
  expect(await page()).toMatch(
    /A part of your order is on its way .*Parcel 2 .*AB2 .*Parcel 1 .*Lost .*another parcel: Scarf/u,
  );
  await shop.staff("orders.send", { id, items: [{ line: scarf, quantity: 1 }], tracking: null });
  await shop.advance(20 * day);
  await report(2, "delivered");
  await report(3, "delivered");
  expect(await page()).toMatch(
    /Your order has arrived .*Parcel 3 .*Delivered .*30 Mar 2027.*Parcel 2 .*Delivered .*30 Mar 2027/u,
  );
  // The month begins on the day that it arrived.
  await shop.advance(20 * day);
  expect(await page()).toContain("Leeds");
  await shop.advance(11 * day);
  expect(await page()).not.toContain("Leeds");
});

it("cancels what got lost with its money, and takes it into the stock if it turns up", async () => {
  const { shop, id, order, stock, jumpers, scarf } = await sellThree();
  await shop.staff("orders.send", { id, items: [{ line: jumpers, quantity: 2 }], tracking: null });
  await shop.staff("orders.send", { id, items: [{ line: scarf, quantity: 1 }], tracking: null });
  await expect(shop.staff("orders.report", { id, parcel: null, state: "lost" })).rejects.toThrow(
    "Say which one it is",
  );
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  const cancelled = { id, once: "lost", parcel: 1, amount: pounds(2000) };
  await shop.staff("orders.cancel_parcel_and_refund", cancelled);
  await shop.staff("orders.cancel_parcel_and_refund", cancelled);
  await shop.settle();
  expect(await order()).toMatchObject({
    status: "sent",
    lines: [{ cancelled: 2 }, { withBuyer: 1 }],
    returns: [{ parcel: 1, amount: pounds(2000) }],
  });
  expect(await stock()).toMatchObject({ stock: 7 });
  expect(await shop.refunds()).toHaveLength(1);

  // Code can't say whether it can be sold, so somebody has to look.
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  expect(await stock()).toMatchObject({ stock: 7 });
  expect((await order()).parcels[0]).toMatchObject({ isUnseen: true });
  await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
  expect(await stock()).toMatchObject({ stock: 9 });
  // What is known of its things has changed twice since, and the decision was about the parcel.
  await shop.staff("orders.cancel_parcel_and_refund", cancelled);
  for (const changed of [{ amount: pounds(1000) }, { parcel: 2 }])
    await expect(
      shop.staff("orders.cancel_parcel_and_refund", { ...cancelled, ...changed }),
    ).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  await expect(
    shop.staff("orders.cancel_parcel", { id, once: "lost", parcel: 1 }),
  ).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  await shop.settle();
  expect(await shop.refunds()).toHaveLength(1);
  expect(await stock()).toMatchObject({ stock: 9 });
  expect(await brokenRules(shop)).toEqual({});
});

it("cancels a lost parcel once without a refund, also after it came back", async () => {
  const { shop, id, order, stock, jumpers, scarf } = await sellThree();
  await shop.staff("orders.send", { id, items: [{ line: jumpers, quantity: 2 }], tracking: null });
  await shop.staff("orders.send", { id, items: [{ line: scarf, quantity: 1 }], tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  const cancel = (parcel: number, once = "lost") =>
    shop.staff("orders.cancel_parcel", { id, once, parcel });
  await cancel(1);
  await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
  const after = await stock();
  await cancel(1);
  await expect(cancel(2)).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  await expect(cancel(1, "another click")).rejects.toMatchObject({ code: "condition" });
  expect(await stock()).toEqual(after);
  expect((await order()).returns).toHaveLength(1);
  expect(await shop.refunds()).toEqual([]);
});

it("takes the parcel of a cancelled order into the stock without asking anybody", async () => {
  const { shop, id, order, stock, report } = await sendAll();
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  await report("back", 1);
  expect(await stock()).toMatchObject({ stock: 8 });
  expect((await order()).parcels).toMatchObject([{ state: "back", decided: "cancelled" }]);
  expect(await brokenRules(shop)).toEqual({});
});

it("counts an order once until staff decide about its last lost parcel", async () => {
  const { shop, id, jumpers } = await sellThree();
  const items = [{ line: jumpers, quantity: 2 }];
  await shop.staff("orders.send", { id, items, tracking: "AB1" });
  await shop.staff("orders.send", { id, tracking: "AB2" });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.report", { id, parcel: 2, state: "lost" });

  const toDecide = async () => (await shop.staff("orders.waiting", {})).toDecide;
  expect(await toDecide()).toBe(1);
  await shop.staff("orders.send_again", { id, parcel: 1 });
  expect(await toDecide()).toBe(1);
  await shop.staff("orders.send_again", { id, parcel: 2 });
  expect(await toDecide()).toBe(0);
});

it("cancels a lost parcel a single time, and not one that arrived meanwhile", async () => {
  const { shop, id, jumpers, order } = await sellThree();
  const items = [{ line: jumpers, quantity: 1 }];
  for (const once of ["one", "two"])
    await shop.staff("orders.send", { id, items, once, tracking: once });
  const report = (parcel: number, state: "lost" | "delivered") =>
    shop.staff("orders.report", { id, parcel, state });
  await report(1, "lost");
  await report(2, "lost");
  const cancel = (parcel: number, once: string) =>
    shop.staff("orders.cancel_parcel_and_refund", { id, parcel, once, amount: pounds(1000) });
  const both = await Promise.allSettled([cancel(1, "Asha's click"), cancel(1, "Ben's click")]);
  expect(both.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  await report(2, "delivered");
  await expect(cancel(2, "A late click")).rejects.toThrow("changed this order");
  await shop.settle();
  expect(await shop.refunds()).toHaveLength(1);
  expect((await order()).lines[0]).toMatchObject({ cancelled: 1, withBuyer: 1 });
  expect(await brokenRules(shop)).toEqual({});
});

it("never puts torn things on sale because the courier says back once more", async () => {
  const { shop, id, order, stock, report, jumpers } = await sendAll();
  await report("back", 1);
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  // Nine were there, and one of the two is torn.
  expect(await stock()).toMatchObject({ stock: 8 });
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  expect(await stock()).toMatchObject({ stock: 8 });
  expect((await order()).parcels[0]?.things).toContainEqual(
    expect.objectContaining({ line: jumpers, unfit: 1 }),
  );
});

it("keeps the latest report, in whatever order the courier sends them", async () => {
  const { shop, id, order, stock } = await sendAll();
  const start = shop.now();
  await shop.advance(day);
  const hour = 60 * 60_000;
  const report = (state: "refused" | "delivered" | "lost", hours: number) =>
    shop.staff("orders.report", { id, parcel: 1, state, at: start + hours * hour });
  await report("delivered", 6);
  const receivedAt = shop.now();
  await report("refused", 2);
  expect(await order()).toMatchObject({
    status: "delivered",
    parcels: [
      {
        observations: [
          { state: "delivered", at: start + 6 * hour, applied: true },
          { state: "refused", at: start + 2 * hour, receivedAt, applied: false },
        ],
      },
    ],
  });

  // Nobody knew where it was, and it had arrived long before.
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  expect(await stock()).toMatchObject({ stock: 5, toSend: 2 });
  await report("delivered", 7);
  expect(await order()).toMatchObject({
    status: "delivered",
    parcels: [{ arrivedAt: start + 7 * hour, decided: null }],
  });
  expect(await stock()).toMatchObject({ stock: 7, toSend: 0 });
  expect(await brokenRules(shop)).toEqual({});
});
