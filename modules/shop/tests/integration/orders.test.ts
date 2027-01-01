import { assert, expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, browserOf, startedOrder, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds, type Shop } from "../site.ts";
import { splitOrder } from "../split-order.ts";

const post = { delivery: "post" };

/** An order of three jumpers in S for £10.00 in all and one in M for £20.50, with £3.95 for the post. */
async function sellOne(shop: Shop) {
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9], M: [2050, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await shop.advance(1);
  await asha.add(jumper.ids["M"] ?? "");
  const id = await asha.buy(post);
  const { lines, payment } = await shop.staff("orders.get", { order: id });
  const [small = "", medium = ""] = lines.map((line) => line.id);
  return { asha, jumper, id, payment: payment ?? "", small, medium };
}

it("pages paid orders including a disputed payment but excludes a deposit with a balance due", async () => {
  const shop = await openShop();
  const { asha, jumper, id } = await sellOne(shop);
  await shop.takeBack(500);
  await shop.advance(1);
  await asha.add(jumper.ids["S"] ?? "");
  const pickup = await asha.buy({ delivery: "collect" });
  await shop.staff("orders.ready", { id: pickup });
  await shop.advance(1);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await asha.add(jumper.ids["S"] ?? "");
  const deposit = await asha.buy(post);

  const business = { actor: "business", staff: null } as const;
  const page = { limit: 1, cursor: null, total: true };
  expect(await shop.staff("orders.one", { id }, business)).toMatchObject({ status: "paid" });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    isReleased: false,
    funding: { held: true, due: pounds(0) },
  });
  const first = await shop.staff("orders.all", { ...page, status: "paid" }, business);
  expect(first).toMatchObject({ items: [{ id: pickup, status: "paid" }], total: 2 });
  assert.isNotNull(first.nextCursor);
  expect(
    await shop.staff("orders.all", { ...page, status: "paid", cursor: first.nextCursor }, business),
  ).toMatchObject({ items: [{ id, status: "paid" }], nextCursor: null });
  expect(await shop.staff("orders.all", { ...page, status: "unpaid" }, business)).toMatchObject({
    items: [{ id: deposit, status: "unpaid" }],
    total: 1,
  });
});

it("takes a part of an order back, with the money or without", async () => {
  const shop = await openShop();
  const { asha, jumper, id, small, medium } = await sellOne(shop);
  const order = () => shop.staff("orders.get", { order: id });
  // Without anything to send, an order would be cancelled.
  expect(await order()).toMatchObject({ canLeaveOut: "some" });
  await shop.staff("orders.send", { id, tracking: null });
  const things = [{ line: small, quantity: 2, restock: true }];
  const amount = await shop.staff("orders.price_of", { id, from: "buyer", things });
  expect(amount).toEqual(pounds(2000));
  const wanted = { id, once: "a-parcel", from: "buyer", things, amount } as const;
  await Promise.all([
    shop.staff("orders.take_back_and_refund", wanted),
    shop.staff("orders.take_back_and_refund", wanted),
  ]);
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 2000 }]);

  // The other one is broken, so it isn't sold again.
  await shop.staff("orders.take_back", {
    id,
    once: "another",
    from: "buyer",
    things: [{ line: small, quantity: 1, restock: false }],
  });
  await expect(
    shop.staff("orders.take_back", {
      id,
      once: "too-many",
      from: "buyer",
      things: [{ line: small, quantity: 1, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff("orders.take_back_and_refund", {
      id,
      once: "too-much",
      from: "buyer",
      things: [{ line: medium, quantity: 1, restock: true }],
      amount: pounds(9999),
    }),
  ).rejects.toMatchObject({ code: "invalid" });

  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toMatchObject({ stock: 8 });
  expect(stock(jumper.ids["M"])).toMatchObject({ stock: 8 });
  expect(await order()).toMatchObject({
    status: "sent",
    refunded: pounds(2000),
    canLeaveOut: "none",
    lines: [
      { returned: 3, withBuyer: 0 },
      { returned: 0, withBuyer: 1 },
    ],
    returns: [{ amount: pounds(2000), by: "Mira" }, { amount: null }],
  });
  expect(await asha.order(id)).toMatchObject({
    status: "sent",
    lines: [{ quantity: 3, returned: 3 }, { returned: 0 }],
  });
  expect(shop.events).toMatchObject([
    { name: "order.paid" },
    { name: "payment.paid", event: { payment: { orderId: id, source: "shop" } } },
    {
      name: "refund.approved",
      event: {
        amount: pounds(2000),
        payment: {
          orderId: id,
          source: "shop",
          refunded: pounds(2000),
          goingBack: pounds(2000),
          confirmed: pounds(0),
        },
      },
    },
    {
      name: "refund.succeeded",
      event: {
        amount: pounds(2000),
        payment: { orderId: id, confirmed: pounds(2000), goingBack: pounds(0) },
      },
    },
  ]);
});

it("never takes other things for the ones of a first try whose answer got lost", async () => {
  const shop = await openShop();
  const { jumper, id, small, medium } = await sellOne(shop);
  const first = {
    id,
    once: "one-dialog",
    from: "shelf",
    things: [{ line: small, quantity: 1, restock: true }],
    amount: pounds(1000),
  } as const;
  const others = [{ line: medium, quantity: 1, restock: true }];
  await shop.staff("orders.take_back_and_refund", first);
  await shop.staff("orders.take_back_and_refund", first);
  await expect(
    shop.staff("orders.take_back_and_refund", { ...first, things: others }),
  ).rejects.toThrow("Your first try worked");
  await expect(
    shop.staff("orders.take_back", { id, once: first.once, from: "shelf", things: others }),
  ).rejects.toThrow("Your first try worked");
  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toMatchObject({ stock: 7 });
  expect(stock(jumper.ids["M"])).toMatchObject({ stock: 8 });
});

it("cancels an order, gives everything back and sells the things again", async () => {
  const shop = await openShop();
  const { asha, jumper, id, small, medium } = await sellOne(shop);
  await expect(
    shop.staff("orders.take_back", {
      id,
      once: "all",
      from: "shelf",
      things: [
        { line: small, quantity: 3, restock: true },
        { line: medium, quantity: 1, restock: true },
      ],
    }),
  ).rejects.toThrow("Cancel it instead");
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "one-is-missing",
    from: "shelf",
    things: [{ line: small, quantity: 1, restock: false }],
    amount: pounds(1000),
  });
  await shop.staff("orders.cancel", { id });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1000 }, { minorUnits: 4445 }]);
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
  expect(shop.events.filter(({ name }) => name === "order.cancelled")).toMatchObject([
    { event: { order: { id, status: "cancelled" } } },
  ]);
  const refunds = shop.events.filter(({ name }) => name === "refund.approved");
  expect(refunds).toMatchObject([
    {
      event: {
        amount: pounds(1000),
        payment: { source: "shop", orderId: id, refunded: pounds(1000), status: "paid" },
      },
    },
    {
      event: {
        amount: pounds(4445),
        payment: { source: "shop", orderId: id, refunded: pounds(5445), status: "refunded" },
      },
    },
  ]);
  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toEqual({ stock: 8, held: 0, toSend: 0 });
  expect(stock(jumper.ids["M"])).toEqual({ stock: 9, held: 0, toSend: 0 });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
});

it("takes the parcel of a cancelled order back into the stock", async () => {
  const shop = await openShop();
  const { jumper, id, small, medium } = await sellOne(shop);
  const parcel = {
    id,
    once: "the-parcel",
    from: "buyer",
    things: [
      { line: small, quantity: 3, restock: true },
      { line: medium, quantity: 1, restock: false },
    ],
  } as const;
  await shop.staff("orders.send", { id, tracking: null });
  await shop.staff("orders.cancel", { id });
  const stock = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"]);
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 0 });
  await shop.staff("orders.take_back", parcel);
  expect(await stock()).toEqual({ stock: 9, held: 0, toSend: 0 });

  const other = await sellOne(shop);
  await expect(shop.staff("orders.take_back", { ...parcel, id: other.id })).rejects.toMatchObject({
    code: "condition",
  });
  await shop.staff("orders.cancel", { id: other.id });
  expect(await shop.staff("orders.get", { order: other.id })).toMatchObject({
    canLeaveOut: "none",
  });
  await expect(
    shop.staff("orders.take_back", {
      ...parcel,
      id: other.id,
      once: "never-sent",
      from: "shelf",
      things: [{ line: other.small, quantity: 1, restock: true }],
    }),
  ).rejects.toThrow("cancelled before it was sent");
});

it("keeps an order whose money the buyer's bank took back, until staff cancel it", async () => {
  const shop = await openShop();
  const { asha, jumper, id } = await sellOne(shop);
  await shop.takeBack(5445);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    total: pounds(5445),
    disputed: pounds(5445),
    refunded: pounds(0),
    retained: pounds(0),
  });
  expect(await asha.order(id)).toMatchObject({ status: "paid" });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await shop.staff("money.alerts", {})).toEqual([]);
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toMatchObject({ stock: 9, toSend: 0 });
  expect(await shop.refunds()).toHaveLength(1);
});

it("treats the payment of an order as any other, for staff and for the site", async () => {
  const shop = await openShop();
  const { asha, jumper, id, payment } = await sellOne(shop);
  expect(
    (await shop.staff("money.payments", { search: "asha", show: "all", cursor: null })).items,
  ).toMatchObject([{ id: payment, title: "Order 1001", standing: "paid" }]);
  expect(await shop.staff("money.payment", { id: payment })).toMatchObject({ order: id });
  const prepare = () => shop.staff("money.prepare_refund", { payment, left: null });
  const give = async (minorUnits: number, keep: boolean) => {
    const { left, seen } = await prepare();
    return shop.staff("money.refund", {
      payment,
      amount: pounds(minorUnits),
      keep,
      left,
      seen,
      once: `${minorUnits}`,
    });
  };

  expect(await prepare()).toMatchObject({
    left: pounds(5445),
    cancels: { order: "Order 1001", usual: pounds(5445), most: pounds(5445) },
  });
  await give(445, true);
  expect(await asha.order(id)).toMatchObject({ status: "paid" });
  // They keep a pound of it, and the order is cancelled all the same.
  await give(4900, false);
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toMatchObject({ stock: 9 });
  expect(await prepare()).toMatchObject({ left: pounds(100), cancels: null });
  await shop.settle();
  expect((await shop.staff("money.payment", { id: payment })).story.at(-1)?.words).toContain(
    "went back",
  );

  const range = { from: null, until: null, accountId: null, cursor: null };
  expect((await shop.call("payments.all", range)).items).toMatchObject([
    {
      id: payment,
      title: "Order 1001",
      amount: pounds(5445),
      refunds: [{ amount: pounds(445) }, { amount: pounds(4900) }],
    },
  ]);
  expect((await shop.call("payments.all", range, { visitor: asha.visitor })).items).toHaveLength(1);
});

it("lets staff find orders waiting to be sent, oldest first", async () => {
  const shop = await openShop();
  const { id } = await sellOne(shop);
  await shop.advance(1000);
  await sellOne(shop);
  const find = async (search: string) =>
    (await shop.staff("orders.list", { show: "to_send", search, cursor: null })).items.map(
      ({ number }) => number,
    );
  // Whoever has waited longest is next.
  expect(await find("")).toEqual(["1001", "1002"]);
  expect(await find("1002")).toEqual(["1002"]);
  expect(await find("100")).toEqual([]);
  expect(await find("verm ash")).toEqual(["1001", "1002"]);
  expect(await find("ASHA@home.example")).toHaveLength(2);
  expect(await find("ben")).toEqual([]);

  await shop.staff("orders.send", { id, tracking: null });
  expect(await find("")).toEqual(["1002"]);
});

it("exports paid orders and refunds under the right English and French headings", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { title: "Shirt", sizes: { S: [3000, 3] } });
  const coat = await addProduct(shop, { title: "Coat", sizes: { M: [6000, 1] } });
  const asha = browserOf(shop, "asha");
  await asha.add(shirt.ids["S"] ?? "", 2);
  await asha.add(coat.ids["M"] ?? "");
  const id = await asha.buy(post);
  await shop.staff("orders.send", { id, tracking: null });
  const { lines } = await shop.staff("orders.get", { order: id });
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "shirts",
    from: "buyer",
    things: [{ line: lines[0]?.id ?? "", quantity: 2, restock: true }],
    amount: pounds(6000),
  });
  await shop.settle();

  await addCode(shop, { code: "TEN", takes: { percent: 10 } });
  await asha.add(shirt.ids["S"] ?? "");
  await asha.useCode("TEN");
  await asha.buy(post);

  const range = {
    from: Date.parse("2027-03-10T00:00:00Z"),
    until: Date.parse("2027-03-11T00:00:00Z"),
  };
  const { name, csv } = await shop.staff("shop.export_orders", range);
  expect(name).toBe("orders-2027-03-10-to-2027-03-10.csv");
  expect(csv.split("\r\n")).toEqual([
    "\uFEFFNumber,Paid on,Status,Name,Email,Phone,Address,Delivery,Things,Code,Price of the things,Discount,Price of the delivery,Order total,Payments received,Refunded,Refunds outstanding,Disputed,Net change,Invoiced,Credited,Tax after credits,Goodwill approved,Credit notes,Currency",
    '1001,2027-03-10,Sent,Asha Verma,asha@home.example,,"1 Mill Street, Leeds, LS1 1AA, United Kingdom",Royal Mail,"Shirt, S × 2; Coat, M",,120.00,0.00,0.00,120.00,120.00,60.00,0.00,0.00,60.00,120.00,60.00,10.00,0.00,CN-0001,GBP',
    '1002,2027-03-10,To send,Asha Verma,asha@home.example,,"1 Mill Street, Leeds, LS1 1AA, United Kingdom",Royal Mail,"Shirt, S",TEN,30.00,3.00,3.95,30.95,30.95,0.00,0.00,0.00,30.95,30.95,0.00,5.16,0.00,,GBP',
    "",
  ]);

  const french = await shop.staff("shop.export_orders", range, {
    staff: { ...mira, language: "fr" },
  });
  expect(french.csv.split("\r\n")).toEqual([
    "\uFEFFNuméro,Payée le,État,Nom,E-mail,Téléphone,Adresse,Livraison,Articles,Code,Prix des articles,Réduction,Prix de la livraison,Total de la commande,Paiements reçus,Remboursé,Remboursements en attente,Contesté,Variation nette,Facturé,Crédité,Taxe après avoirs,Geste commercial approuvé,Avoirs,Devise",
    '1001,2027-03-10,Envoyée,Asha Verma,asha@home.example,,"1 Mill Street, Leeds, LS1 1AA, Royaume-Uni",Royal Mail,"Shirt, S × 2; Coat, M",,120.00,0.00,0.00,120.00,120.00,60.00,0.00,0.00,60.00,120.00,60.00,10.00,0.00,CN-0001,GBP',
    '1002,2027-03-10,À envoyer,Asha Verma,asha@home.example,,"1 Mill Street, Leeds, LS1 1AA, Royaume-Uni",Royal Mail,"Shirt, S",TEN,30.00,3.00,3.95,30.95,30.95,0.00,0.00,0.00,30.95,30.95,0.00,5.16,0.00,,GBP',
    "",
  ]);
});

it("lets an order wait for its payment again if the cash never came", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  const record = (one: string) =>
    shop.staff("money.record", { payment: one, way: "cash", day: "2027-03-10", buyer: null });
  const undo = async (one: string, due: string) => {
    const { left } = await shop.staff("money.payment", { id: one });
    const wrong = {
      payment: one,
      left,
      reason: "Another Asha paid",
      outcome: "owed",
      due,
    } as const;
    const { instead } = await shop.staff("money.was_a_mistake", wrong);
    await shop.settle();
    return shop.staff("money.payment", { id: instead ?? "" });
  };
  await record(payment);
  const stock = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"]);
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 3 });

  const owed = await undo(payment, "2027-03-20");
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 3 });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
  // A week later the price still holds, and the things are still there.
  await shop.advance(7 * day);
  const { bank } = await asha.agree(owed.link ?? "");
  await shop.pay(bank ?? "");
  await asha.comeBack(owed.link ?? "");
  expect(await asha.order(id)).toMatchObject({ status: "paid" });
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 3 });
});

it("cancels an unpaid order and gives its things to others after the last day to pay it", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  const { left } = await shop.staff("money.payment", { id: payment });
  const wrong = { payment, left, reason: "Another Asha paid", outcome: "owed" } as const;
  await shop.staff("money.was_a_mistake", { ...wrong, due: "2027-03-13" });
  await shop.settle();
  const stock = async () => (await stockOf(shop, jumper.id))(jumper.ids["S"]);
  await shop.advance(3 * day);
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 3 });
  expect(await asha.order(id)).toMatchObject({ number: "1001", status: "unpaid" });
  await shop.advance(day);
  expect(await stock()).toEqual({ stock: 9, held: 0, toSend: 0 });
  expect(shop.emails.at(-1)?.subject).toBe("Your order 1001 is cancelled");
  const { createdAt } = (await asha.order(id)) ?? {};
  expect(shop.events).toMatchObject([
    { name: "order.paid", event: { order: { createdAt } } },
    { name: "payment.paid" },
    { name: "order.cancelled", event: { order: { status: "cancelled", createdAt } } },
  ]);
});

/** Asha's order that isn't paid after all, and that she can pay in the next two months. */
async function openUnpaid() {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  const { left } = await shop.staff("money.payment", { id: payment });
  const wrong = { payment, left, reason: "Another Asha paid", outcome: "owed" } as const;
  const { instead } = await shop.staff("money.was_a_mistake", { ...wrong, due: "2027-05-10" });
  const order = () => shop.staff("orders.one", { id });
  return { shop, bill: instead ?? "", order };
}

it("keeps an unpaid order until its last day, and forgets whose it was a month later", async () => {
  const { shop, order } = await openUnpaid();
  await shop.advance(58 * day);
  await shop.runJob("shop.tidy", {});
  expect(await order()).toMatchObject({ status: "unpaid" });
  await shop.advance(30 * day);
  await shop.runJob("shop.tidy", {});
  expect(await order()).toMatchObject({ status: "cancelled" });
  await shop.advance(5 * day);
  await shop.runJob("shop.tidy", {});
  expect(await order()).toBeNull();
});

it("asks staff about an unpaid order that is packed already", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay({ delivery: "collect" });
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  await shop.staff("orders.ready", { id });
  const wrong = { payment, left: pounds(3000), reason: "Another Asha paid" } as const;
  await shop.staff("money.was_a_mistake", { ...wrong, outcome: "owed", due: "2027-03-13" });
  await shop.advance(5 * day);
  await shop.runJob("shop.tidy", {});
  expect(await shop.attention()).toMatchObject([{ title: "Order 1001 isn't paid" }]);
  expect(await asha.order(id)).toMatchObject({ status: "unpaid", collect: { isReady: false } });
});

it("forgets whose order it was a month after its bill was taken back, and not on its last day", async () => {
  const { shop, bill, order } = await openUnpaid();
  await shop.staff("money.take_bill_back", { payment: bill, cancels: false });
  await shop.advance(31 * day);
  await shop.runJob("shop.tidy", {});
  expect(await order()).toBeNull();
});

it("forgets old checkouts and an edited order that turned out to be unpaid", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 9], M: [1000, 9] } });
  const small = ids["S"] ?? "";
  const medium = ids["M"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(small);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  const read = () => shop.staff("orders.get", { order: id });
  const { revision, lines } = await read();
  const line = lines[0]?.id ?? "";
  const change = { id, revision, line, variant: medium };
  const { reviewed } = await shop.staff("orders.review_revision", change);
  await shop.staff("orders.apply_revision", { ...change, reviewed, buyerApproved: true });
  const edit = {
    id,
    revision: (await read()).revision,
    changes: [],
    additions: [{ variant: small, quantity: 1 }],
  };
  const offer = await shop.staff("orders.review_edit", edit);
  const { proposal } = await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed: offer.reviewed,
    action: { kind: "send", minutes: 15 },
  });
  await shop.staff("orders.decide_edit", { id, proposal, action: { kind: "withdraw" } });
  await shop.staff("money.was_a_mistake", {
    payment,
    left: (await shop.staff("money.payment", { id: payment })).left,
    reason: "Another Asha paid",
    outcome: "owed",
    due: "2027-03-20",
  });
  await shop.advance(15 * day);
  expect(await shop.staff("orders.one", { id })).toMatchObject({ status: "cancelled" });

  const ben = browserOf(shop, "ben");
  await ben.add(small);
  const checkout = await ben.checkout();
  await shop.advance(40 * day);
  await shop.runJob("shop.tidy", {});
  expect(await shop.staff("orders.one", { id })).toBeNull();
  expect((await ben.get(checkout)).status).toBe(404);
});

it("keeps an approved refund and its credit note when the cash turned out to be a mistake", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const variant = ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(variant, 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  const manager = { staff: { ...mira, passedSecondStep: true } };
  const goodwill = { id, for: { kind: "goodwill", payment, amount: pounds(500) } } as const;
  const { seen } = await shop.staff("orders.review_refund", goodwill, manager);
  await shop.staff("orders.approve_refund", { ...goodwill, seen, once: "late" }, manager);
  await shop.settle();
  await shop.staff("money.was_a_mistake", {
    payment,
    left: (await shop.staff("money.payment", { id: payment })).left,
    reason: "Another Asha paid",
    outcome: "owed",
    due: "2027-03-20",
  });
  await shop.advance(15 * day);

  const ben = browserOf(shop, "ben");
  await ben.add(variant);
  const checkout = await ben.checkout();
  await shop.advance(40 * day);
  await shop.runJob("shop.tidy", {});
  expect((await ben.get(checkout)).status).toBe(404);
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({ status: "cancelled" });
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([
    { amount: pounds(500), credits: [{ number: "CN-0001", amount: pounds(500) }] },
  ]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001", gross: pounds(3395) },
    { number: "CN-0001", corrects: ["INV-0001"], gross: pounds(500) },
    { number: "CN-0002", corrects: ["INV-0001"], gross: pounds(2895) },
  ]);
});

it("asks only for the money of an order that is on its way already", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  await shop.staff("orders.send", { id, tracking: null });
  const { instead } = await shop.staff("money.was_a_mistake", {
    payment,
    left: pounds(3395),
    reason: "Another Asha paid",
    outcome: "owed",
    due: null,
  });
  expect(await asha.order(id)).toMatchObject({ status: "sent" });
  await shop.settle();
  expect(shop.emails.at(-1)?.text).toContain("Please pay it by 24 March 2027.");
  expect(shop.emails.at(-1)?.text).not.toContain("we cancel the order");
  expect(await shop.staff("money.payment", { id: instead ?? "" })).toMatchObject({
    standing: "open",
    amount: pounds(3395),
    order: id,
  });
  // The buyer has the things, so this price is for good, and nobody packs them twice.
  await shop.advance(40 * day);
  const { link } = await shop.staff("money.payment", { id: instead ?? "" });
  const { bank } = await asha.agree(link ?? "");
  await shop.pay(bank ?? "");
  await asha.comeBack(link ?? "");
  expect(await shop.staff("money.payment", { id: instead ?? "" })).toMatchObject({
    standing: "paid",
  });
  expect(await asha.order(id)).toMatchObject({ status: "sent" });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 6,
    held: 0,
    toSend: 0,
  });
});

it("cancels an order whose cash never came, if the buyer doesn't want it any more", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  await asha.goToPay(post);
  const { id, payment } = await startedOrder(shop);
  await shop.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  await shop.staff("money.was_a_mistake", {
    payment,
    left: pounds(3395),
    reason: "Another Asha paid",
    outcome: "cancel",
    due: null,
  });
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 9,
    held: 0,
    toSend: 0,
  });
});

it("keeps nothing for somebody who was about to pay when they delete their account", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "tab", "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  const { url } = await asha.goToPay(post);
  const { payment } = await startedOrder(shop);
  await shop.erase("asha");
  expect(await shop.staff("money.payment", { id: payment })).toMatchObject({
    standing: "cancelled",
  });
  expect((await asha.get(`${url}/go`)).html).not.toContain("/pakshi/pretend/");
  expect(await shop.paymentsAtBank()).toEqual([]);
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 9,
    held: 0,
    toSend: 0,
  });
});

/** Somebody buys a jumper by post, and anybody else can open the link of the order. */
async function buyOne(account: string | null = null) {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "tab", account);
  await asha.add(jumper.ids["S"] ?? "", 2);
  const { bank, url } = await asha.goToPay(post);
  const { id } = await startedOrder(shop);
  const link = async () => {
    const order = await shop.staff("orders.one", { id });
    assert.isNotNull(order);
    return new URL(order.url).pathname;
  };
  const elsewhere = browserOf(shop, "another-device");
  const read = async (path: string) => (await elsewhere.get(path)).text;
  return { shop, asha, bank: bank ?? "", url, id, link, elsewhere, read };
}
const notThere = "There is no such order";

it("only shows the address and tracking on an old receipt to its signed-in buyer", async () => {
  const { shop, asha, elsewhere, bank, url, id } = await buyOne("asha");
  await shop.pay(bank);
  await asha.comeBack(url);
  const tracking = "https://post.example/AB1";
  await shop.staff("orders.send", { id, tracking });
  await shop.advance(31 * day);

  const order = await shop.staff("orders.one", { id });
  expect(order).toMatchObject({
    id,
    accountId: "asha",
    buyer: { email: "asha@home.example", name: "Asha Verma" },
    address: { city: "Leeds" },
    parcels: [{ trackingUrl: tracking }],
  });

  const visitor = await elsewhere.order(id);
  const owner = await asha.order(id);
  for (const receipt of [visitor, owner]) {
    expect(receipt).toMatchObject({ id, status: "sent", total: pounds(2395) });
    expect(receipt).not.toHaveProperty("buyer");
    expect(receipt).not.toHaveProperty("accountId");
  }
  expect(visitor).toMatchObject({
    buyerName: null,
    address: null,
    parcels: [{ tracking: null, trackingUrl: null }],
    receipts: [],
    documents: [],
    exchanges: [],
    leftOut: { signInUrl: expect.any(String) },
  });
  expect(owner).toMatchObject({
    buyerName: "Asha Verma",
    address: { city: "Leeds" },
    parcels: [{ trackingUrl: tracking }],
    receipts: [{ amount: pounds(2395) }],
    leftOut: null,
  });
});

it("says on the page of an order what matters now, to whoever has the link", async () => {
  const { shop, bank, id, link, read } = await buyOne();
  // Even somebody who knows the unissued secret cannot read an unfinished order.
  const [draft] = await shop.rows("SELECT link FROM shop_orders WHERE id = ?", id);
  const secret = `/pakshi/order/${String(draft?.["link"])}`;
  expect(await read(secret)).toContain(notThere);
  await shop.pay(bank, { days: 3 });
  await shop.compareWithBank();
  const page = await link();
  expect(page).toBe(secret);
  expect(await read(page)).toContain("You don't have to pay again.");
  await shop.advance(4 * day);
  expect(await read(page)).toContain("Thank you, Asha Verma");

  await shop.staff("orders.send", { id, tracking: "https://post.example/AB1" });
  await shop.settle();
  expect(await read(page)).toMatch(/We sent your order on 14 March 2027 .*See where it is.*Leeds/u);
  expect(shop.emails.at(-1)?.text).toContain(page);
  // Somebody looks for the old email in summer.
  await shop.advance(31 * day);
  const later = await read(page);
  expect(later).toMatch(/Moor jumper, S × 2 £20.00.*only here for 30 days/u);
  for (const secret of ["Asha", "Leeds", "See where it is"]) expect(later).not.toContain(secret);
  const mine = browserOf(shop, "new-phone", "asha");
  expect((await mine.get(page)).text).toMatch(/See where it is.*Leeds/u);
});

it("ends the links in old emails once an order has another email address or no buyer", async () => {
  const { shop, asha, bank, url, id, link, read } = await buyOne();
  await shop.pay(bank);
  await asha.comeBack(url);
  // Asha mistyped her address, and calls.
  const first = await link();
  const address = {
    line1: "99 Secret Lane",
    line2: "",
    city: "York",
    region: "",
    postcode: "YO1 7HH",
    country: "GB",
  };
  const buyer = { id, name: "Asha Verma", phone: null, address };
  const get = () => shop.staff("orders.get", { order: id });
  await shop.staff("orders.change_buyer", {
    ...buyer,
    revision: (await get()).revision,
    email: "asha@new.example",
  });
  expect(await read(first)).toContain(notThere);
  const second = await link();
  expect(await read(second)).toContain("99 Secret Lane");
  await shop.settle();
  expect(shop.emails.at(-1)).toMatchObject({
    to: "asha@new.example",
    subject: "The new link to your order 1001",
    text: expect.stringContaining(second),
  });
  // She has sent that one to a group of friends.
  await shop.staff("orders.new_link", { id });
  await shop.settle();
  expect(await read(second)).toContain(notThere);
  expect(shop.emails.at(-1)?.text).toContain(await link());
  await shop.staff("orders.change_buyer", {
    ...buyer,
    revision: (await get()).revision,
    email: "asha@home.example",
  });

  const third = await link();
  await shop.changeAddress("asha", "asha@home.example", "asha@work.example");
  expect(await read(third)).toContain(notThere);
  const last = await link();
  // Nobody can be deleted before their order has left.
  await shop.staff("orders.send", { id, tracking: null });
  await shop.erase("asha");
  expect(await read(last)).toContain(notThere);
});

it("says that money went back only once the bank has sent it", async () => {
  const { shop, asha, bank, url, id, link, read } = await buyOne();
  await shop.pay(bank);
  await asha.comeBack(url);
  await shop.bankAnswersRefunds("refused");
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  const page = await read(await link());
  expect(page).toMatch(/Your order is cancelled.*Refund pending £23.95/u);
  expect(page).not.toContain("Refunded");
});

it("leads a buyer to their order while the bank takes its time, and nobody else", async () => {
  const { shop, asha, bank, url, link, elsewhere } = await buyOne();
  await shop.pay(bank, { days: 3 });
  expect((await asha.comeBack(url)).location).toBe(await link());
  // The bank opens its own browser, and a friend can have the link for paying.
  const waiting = await elsewhere.comeBack(url);
  expect(waiting).toMatchObject({ location: null });
  expect(waiting.text).toContain("Your payment is on its way");
  await shop.advance(4 * day);
  const paid = await elsewhere.get(url);
  expect(paid).toMatchObject({ location: null });
  expect(paid.text).toContain("This order is paid.");
});

it("tells the site when staff prepare a collection, undo it and hand the order over", async () => {
  const shop = await openShop({ hear: ["order.ready", "order.reverted", "order.collected"] });
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 2] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  await shop.settle();
  const before = shop.events.length;
  const { parcel } = await shop.staff("orders.ready", { id });
  await shop.settle();
  await shop.staff("orders.step_back", { id, parcel, from: "ready" });
  await shop.settle();
  await shop.staff("orders.collected", { id });
  await shop.settle();
  expect(shop.events.slice(before)).toMatchObject([
    { name: "order.ready", event: { orderId: id } },
    { name: "order.reverted", event: { orderId: id, from: "ready" } },
    { name: "order.collected", event: { orderId: id } },
  ]);
});

it("keeps sales, orders and buyer contacts behind their respective permissions", async () => {
  const shop = await openShop();
  await sellOne(shop);
  const range = { from: 0, until: shop.now() + 1 };
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  const accounts = { staff: { ...mira, permissions: ["payments.read"] as const } };
  const sales = { staff: { ...mira, permissions: ["payments.read", "orders.read"] as const } };
  await expect(shop.staff("shop.sales", range, packer)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(shop.staff("shop.export_orders", range, accounts)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await shop.staff("shop.sales", range, accounts)).toMatchObject({ orders: 1, recent: [] });
  const { csv } = await shop.staff("shop.export_orders", range, sales);
  expect(csv).toContain("1001,2027-03-10,To send,,,,,Royal Mail");
  expect(await shop.staff("shop.sales", range, sales)).toMatchObject({
    recent: [{ name: null, customer: null }],
  });
  await expect(
    shop.staff("shop.sales", { ...range, customer: "asha" }, sales),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await shop.staff("shop.sales", { ...range, customer: "asha" })).toMatchObject({
    orders: 1,
  });
  expect(await shop.staff("shop.sales", { ...range, customer: "someone-else" })).toMatchObject({
    orders: 0,
    recent: [],
  });
});

it("keeps a provider payout and fees on their own day, separate from order receipts", async () => {
  const shop = await openShop();
  const { id } = await sellOne(shop);
  const midnight = Date.parse("2027-03-11T00:00:00Z");
  const yesterday = { from: midnight - day, until: midnight, order: id };
  await shop.advance(day);
  await shop.compareWithBank();
  expect(await shop.staff("shop.sales", yesterday)).toMatchObject({
    retained: pounds(5445),
    payouts: [],
  });
  expect(
    await shop.staff("shop.sales", { from: midnight, until: midnight + day, order: id }),
  ).toMatchObject({
    orders: 0,
    total: pounds(0),
    retained: pounds(0),
    payouts: [
      {
        state: "reported",
        reference: "PAYOUT 2027-03-11",
        fees: pounds(54),
        received: pounds(5391),
      },
    ],
  });
});

it("reports each receipt on its own day and counts the order once across both days", async () => {
  const { shop, buyer, link } = await splitOrder();
  const from = shop.now() - 1000;
  await shop.advance(day);
  const next = shop.now();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(link.url);
  const until = next + day;
  expect(await shop.staff("shop.sales", { from, until })).toMatchObject({
    orders: 1,
    total: pounds(3000),
  });
  await shop.bankAnswers(true);
  await buyer.comeBack(link.url);
  expect(await shop.staff("shop.sales", { from, until })).toMatchObject({
    orders: 1,
    total: pounds(12000),
  });
  expect(await shop.staff("shop.sales_over_time", { steps: [from, next], until })).toMatchObject([
    { orders: 1, total: pounds(3000) },
    { orders: 1, total: pounds(9000) },
  ]);
  expect(await shop.staff("shop.sales_over_time", { steps: [from], until })).toMatchObject([
    { orders: 1, total: pounds(12000) },
  ]);
});
