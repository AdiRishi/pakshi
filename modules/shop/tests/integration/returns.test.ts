import { createHmac } from "node:crypto";

import { ask, CurrentWork } from "@repo/module/runtime";
import { secret } from "@repo/payments/pretend";
import { ProviderRefused, ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { orders } from "../../src/contract/orders.ts";
import { addProduct, addDeliveries, browserOf, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds } from "../site.ts";
import { twoParcels } from "../split-order.ts";

it("refunds both shirts against the payments that paid for them", async () => {
  const { shop, id, things } = await twoParcels();
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "both",
    from: "buyer",
    things,
    amount: pounds(6000),
  });
  await shop.settle();
  expect((await shop.refunds()).map((refund) => refund.minorUnits)).toEqual([3000, 3000]);
});

it("inspects each unit once even when another parcel holds the same variant", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { S: [3000, 6] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirt.ids["S"] ?? "", 4);
  const id = await buyer.buy({ delivery: "post" });
  const show = () => shop.staff("orders.get", { order: id });
  const [item] = (await show()).lines;
  assert.isDefined(item);
  const line = item.id;
  await shop.staff("orders.send", { id, tracking: "first", items: [{ line, quantity: 2 }] });
  await shop.staff("orders.send", { id, tracking: "second" });
  const { revision, parcels } = await show();
  const [first] = parcels;
  assert.isDefined(first);
  const things = [
    { line, quantity: 1, restock: true },
    { line, quantity: 1, restock: false },
  ];
  const request = { id, parcel: 1, from: "buyer", revision, once: "inspect", things } as const;
  await expect(
    shop.staff("orders.inspect_return", request, {
      staff: { ...mira, permissions: ["orders.fulfil"] },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await shop.staff("orders.inspect_return", request);
  await shop.staff("orders.inspect_return", request);
  await expect(
    shop.staff("orders.inspect_return", { ...request, parcel: 2 }),
  ).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  await expect(
    shop.staff("orders.inspect_return", {
      ...request,
      once: "again",
      revision: (await show()).revision,
    }),
  ).rejects.toMatchObject({ code: "condition", earlier: "none" });
  await expect(
    shop.staff("orders.step_back", { id, parcel: first.id, from: "sent" }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("orders.report", { id, parcel: 1, state: "lost" })).rejects.toMatchObject(
    { code: "condition" },
  );
  expect(await show()).toMatchObject({
    lines: [{ withBuyer: 2, returned: 2 }],
    returns: [{ id: "inspect", parcel: 1, from: "buyer", resolution: null, things, amount: null }],
  });
  expect((await stockOf(shop, shirt.id))(shirt.ids["S"])).toMatchObject({ stock: 3 });
  expect(await shop.refunds()).toEqual([]);
});

it("closes a failed delivery only after inspecting the whole parcel", async () => {
  const { shop, id, show, things, shirts } = await twoParcels();
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  const { revision } = await show();
  const request = { id, parcel: 1, from: "carrier", revision, once: "carrier", things } as const;
  await expect(
    shop.staff("orders.inspect_return", { ...request, things: things.slice(0, 1) }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.inspect_return", request);
  await shop.staff("orders.inspect_return", request);
  await expect(
    shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] }),
  ).rejects.toMatchObject({ code: "condition" });
  const stock = await stockOf(shop, shirts.id);
  expect(stock(shirts.ids["S"])).toMatchObject({ stock: 3 });
  expect(stock(shirts.ids["M"])).toMatchObject({ stock: 2 });
  expect((await show()).returns).toMatchObject([
    { parcel: 1, from: "carrier", things, amount: null },
  ]);
  expect(await shop.refunds()).toEqual([]);
});

it.each([false, true])(
  "refunds postage on an undelivered order without reporting a failed payment, deposit %s",
  async (deposit) => {
    const shop = await openShop();
    await addDeliveries(shop);
    const shirt = await addProduct(shop, { sizes: { S: [6000, 2] } });
    if (deposit) await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
    const buyer = browserOf(shop, "sophie");
    await buyer.add(shirt.ids["S"] ?? "");
    const id = await buyer.buy({ delivery: "post" });
    const balance = (await buyer.order(id))?.toPay;
    if (balance) {
      const { bank } = await buyer.agree(balance.url);
      await shop.pay(bank ?? "");
      await buyer.comeBack(balance.url);
    }
    await shop.staff("orders.send", { id, tracking: "only" });
    await shop.staff("orders.report", { id, parcel: 1, state: "back" });
    const { revision, lines } = await shop.staff("orders.get", { order: id });
    await shop.staff("orders.inspect_return", {
      id,
      revision,
      from: "carrier",
      parcel: 1,
      once: "only",
      things: lines.map(({ id: line, quantity }) => ({ line, quantity, restock: true })),
    });
    await shop.settle();
    expect(await shop.staff("orders.get", { order: id })).toMatchObject({
      status: "cancelled",
      returns: [{ inspected: true, resolution: null }],
    });
    expect((await stockOf(shop, shirt.id))(shirt.ids["S"])).toMatchObject({ stock: 2 });
    expect(await shop.refunds()).toEqual([]);
    const input = { id, for: { kind: "return", inspection: "only" } } as const;
    const { seen, amount } = await shop.staff("orders.review_refund", input, verified);
    expect(amount).toEqual(pounds(6395));
    const work = { request: crypto.randomUUID(), facts: {}, hasFailed: false };
    await shop.during(
      ask(orders, "approve_refund", { ...input, once: "carrier-credit", seen }).pipe(
        Effect.provideService(CurrentWork, work),
      ),
      verified,
    );
    await shop.settle();
    expect(work.hasFailed).toBe(false);
    expect((await shop.refunds()).map((row) => row.minorUnits).toSorted((a, b) => a - b)).toEqual(
      deposit ? [1599, 4796] : [6395],
    );
  },
);

const verified = { staff: { ...mira, passedSecondStep: true } };

async function inspectedShirts() {
  const sale = await twoParcels();
  const { shop, id, show, things } = sale;
  const { revision } = await show();
  const inspection = await shop.staff("orders.inspect_return", {
    id,
    once: "shirts",
    revision,
    from: "buyer",
    parcel: 1,
    things,
  });
  const request = { id, for: { kind: "return", inspection: inspection.id } } as const;
  const review = await shop.staff("orders.review_refund", request, verified);
  const approval = { ...request, once: "credit", seen: review.seen };
  const refunds = () => shop.staff("orders.refunds", { id });
  return { ...sale, review, approval, refunds };
}

it("checks a queued refund only on its own order without sending money", async () => {
  const { shop, buyer, shirts, id, approval, refunds } = await inspectedShirts();
  await buyer.add(shirts.ids["L"] ?? "");
  const other = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.approve_refund", approval, verified);
  const [queued] = await refunds();
  const part = queued?.parts[0];
  assert.isDefined(part);
  expect(part.state).toBe("pending");
  const { refund } = part;
  await expect(
    shop.staff("orders.check_refund", { id: other, refund }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff(
      "orders.check_refund",
      { id, refund },
      {
        staff: { ...verified.staff, permissions: ["payments.refund"] },
      },
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await shop.staff("orders.check_refund", { id, refund }, verified);
  expect(await shop.refunds()).toEqual([]);
  await shop.settle();
  expect(await shop.refunds()).toHaveLength(2);
});

it("reserves the missing £30 until the bank confirms it, even with two callbacks", async () => {
  const { shop, show, shirts, id, buyer, stock, deposit, balance, review, approval, refunds } =
    await inspectedShirts();
  const paid = shop.now() - day;
  await shop.advance(day);
  const returned = shop.now();
  const range = { from: paid, until: returned + day };
  const sentOrders = () => shop.staff("orders.list", { show: "sent", cursor: null, search: null });
  expect((await sentOrders()).items).toMatchObject([{ id, review: "return" }]);
  const [a, b] = await shop.paymentsAtBank();
  assert.isDefined(a);
  assert.isDefined(b);
  const documents = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const [bill] = await documents();
  assert.isDefined(bill);
  const invoice = async () => (await shop.staff("invoices.get", { id: bill.id })).document;
  const original = await invoice();
  expect(original).toMatchObject({ gross: 12000, net: 10000, taxes: [{ amount: 2000 }] });
  expect(review).toMatchObject({
    amount: pounds(6000),
    tax: pounds(1000),
    parts: [
      { payment: deposit, amount: pounds(3000) },
      { payment: balance, amount: pounds(3000) },
    ],
  });
  expect(await shop.refunds()).toEqual([]);
  shop.setRefundResponse(
    (provider) => (asked) =>
      asked.payment === b.reference
        ? provider
            .refund(asked)
            .pipe(
              Effect.andThen(
                new ProviderUnclear({ message: "Reply timed out", keyRefused: false }),
              ),
            )
        : provider.refund(asked),
  );
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.settle();
  const [pending] = await refunds();
  assert.isDefined(pending);
  expect(pending).toMatchObject({
    approval: expect.any(String),
    amount: pounds(6000),
    tax: pounds(1000),
    credits: [{ number: "CN-0001" }],
    inspection: "shirts",
    parts: [
      { payment: deposit, state: "confirmed", amount: pounds(3000), nextCheckAt: null },
      { payment: balance, state: "pending", amount: pounds(3000), nextCheckAt: expect.any(Number) },
    ],
  });
  expect.soft(await shop.staff("shop.sales", range), "Sales before confirmation").toMatchObject({
    orders: 1,
    total: pounds(12000),
    refunded: pounds(3000),
    pending: pounds(3000),
    retained: pounds(9000),
    tax: pounds(1000),
    credited: pounds(6000),
  });
  expect.soft(await buyer.order(id), "Buyer receipts before confirmation").toMatchObject({
    paid: pounds(12000),
    tax: pounds(2000),
    refunded: pounds(3000),
    goingBack: pounds(3000),
    retained: pounds(9000),
    receipts: [
      { purpose: "deposit", amount: pounds(3000), refunded: pounds(3000), goingBack: pounds(0) },
      { purpose: "balance", amount: pounds(9000), refunded: pounds(0), goingBack: pounds(3000) },
    ],
    due: pounds(0),
  });
  const sent = await sentOrders();
  expect.soft(sent.items, "Sent orders before confirmation").toMatchObject([
    {
      id,
      review: null,
      funding: { refunded: pounds(3000), goingBack: pounds(3000), retained: pounds(9000) },
    },
  ]);
  expect.soft((await show()).funding, "Order funding before confirmation").toMatchObject({
    retained: pounds(9000),
    payments: [
      { id: deposit, confirmed: pounds(3000), retained: pounds(0) },
      { id: balance, confirmed: pounds(0), retained: pounds(9000) },
    ],
  });
  const person = (await show()).personId;
  assert.isNotNull(person);
  const history = () => shop.staff("orders.history", { person });
  expect.soft(await history(), "Customer history before confirmation").toMatchObject({
    totals: [
      {
        orders: 1,
        paid: pounds(12000),
        refunded: pounds(3000),
        goingBack: pounds(3000),
        retained: pounds(9000),
      },
    ],
    orders: [
      {
        id,
        payments: [
          { id: deposit, purpose: "deposit" },
          { id: balance, purpose: "balance" },
        ],
        parcels: [{ number: 1 }, { number: 2 }],
        returns: [{ id: "shirts", parcel: 1 }],
        refunds: [{ inspection: "shirts", credits: [{ number: "CN-0001" }] }],
      },
    ],
  });
  const receipt = await shop.staff("money.payment", { id: balance });
  expect.soft(receipt, "Balance before confirmation").toMatchObject({
    sharesOrder: true,
    retained: pounds(9000),
    confirmed: pounds(0),
    goingBack: pounds(3000),
    transfers: [],
  });
  const { approvals } = await shop.staff("money.payment", { id: deposit });
  expect(approvals).toMatchObject([
    {
      id: pending.approval,
      at: pending.at,
      why: expect.stringContaining(mira.name),
      amount: pounds(6000),
      keep: true,
      parts: expect.arrayContaining([
        expect.objectContaining({ source: deposit, amount: pounds(3000) }),
        expect.objectContaining({ source: balance, amount: pounds(3000) }),
      ]),
    },
  ]);
  const part = pending.parts[1];
  assert.isDefined(part);
  const check = { id, refund: part.refund };
  await expect(shop.staff("orders.retry_refund", check, verified)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.staff("orders.approve_refund", approval, verified);
  await expect(
    shop.staff("orders.approve_refund", { ...approval, once: "second" }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await refunds()).toEqual([pending]);
  expect((await shop.staff("money.payment", { id: balance })).approvals).toEqual(approvals);
  await expect(
    shop.staff(
      "orders.review_refund",
      {
        id,
        for: { kind: "goodwill", payment: balance, amount: pounds(6001) },
      },
      verified,
    ),
  ).rejects.toMatchObject({ code: "invalid" });
  await shop.bankAnswers(false);
  await shop.staff("orders.check_refund", check, verified);
  expect(await refunds()).toMatchObject([
    { parts: [{ state: "confirmed" }, { state: "pending" }] },
  ]);
  await shop.bankAnswers(true);
  const body = JSON.stringify({ id: part.refund });
  for (let i = 0; i < 2; i++) {
    const request = new Request("https://loom.example/pakshi/webhooks/pretend", {
      method: "POST",
      body,
      headers: { "pretend-signature": createHmac("sha256", secret).update(body).digest("hex") },
    });
    const response = await shop.fetchPage(request, {
      visitor: { guest: null, session: null, address: "203.0.113.7", preview: null },
    });
    expect(response.status).toBe(200);
    await shop.settle();
    expect(await refunds(), `After callback ${i + 1}`).toMatchObject([
      {
        parts: [
          { payment: deposit, state: "confirmed", nextCheckAt: null },
          { payment: balance, state: "confirmed", nextCheckAt: null },
        ],
      },
    ]);
  }
  expect.soft((await history()).totals, "Customer history after confirmation").toMatchObject([
    {
      orders: 1,
      paid: pounds(12000),
      refunded: pounds(6000),
      goingBack: pounds(0),
      retained: pounds(6000),
    },
  ]);
  const transfers = await shop.refunds();
  expect(transfers).toHaveLength(2);
  for (const { payment, refund } of pending.parts) {
    const reference = payment === deposit ? a.reference : b.reference;
    const sent = transfers.find((one) => one.payment === reference);
    assert(sent);
    expect((await shop.staff("money.payment", { id: payment })).transfers).toMatchObject([
      {
        approval: pending.approval,
        refund,
        reference: sent.id,
        source: payment,
        amount: pounds(3000),
      },
    ]);
  }
  expect(transfers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ payment: a.reference, minorUnits: 3000 }),
      expect.objectContaining({ payment: b.reference, minorUnits: 3000 }),
    ]),
  );
  expect.soft(await buyer.order(id), "Buyer receipts after confirmation").toMatchObject({
    paid: pounds(12000),
    refunded: pounds(6000),
    goingBack: pounds(0),
    due: pounds(0),
    retained: pounds(6000),
    receipts: [
      { purpose: "deposit", refunded: pounds(3000), goingBack: pounds(0) },
      { purpose: "balance", refunded: pounds(3000), goingBack: pounds(0) },
    ],
    documents: [
      { number: "INV-0001" },
      { number: "CN-0001", credit: { amount: pounds(6000), tax: pounds(1000) } },
    ],
  });
  expect.soft(await show(), "Staff order after confirmation").toMatchObject({
    total: pounds(12000),
    tax: pounds(2000),
    lines: [{ returned: 1 }, { returned: 1 }, { returned: 0 }],
    returns: [{ resolution: "refund", amount: pounds(6000) }],
    funding: { retained: pounds(6000) },
  });
  expect.soft(await shop.staff("shop.sales", range), "Sales after confirmation").toMatchObject({
    orders: 1,
    total: pounds(12000),
    refunded: pounds(6000),
    pending: pounds(0),
    retained: pounds(6000),
    tax: pounds(1000),
    credited: pounds(6000),
    things: [{ title: "Field coat", quantity: 1, total: pounds(6000) }],
  });
  expect(
    await shop.staff("shop.sales_over_time", { steps: [paid, returned], until: range.until }),
  ).toMatchObject([
    { orders: 1, total: pounds(12000), refunded: pounds(0), retained: pounds(12000) },
    { orders: 0, total: pounds(0), refunded: pounds(6000), retained: pounds(-6000) },
  ]);
  const { csv } = await shop.staff("shop.export_orders", { from: returned, until: range.until });
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv).toContain("CN-0001");
  const levels = await stockOf(shop, shirts.id);
  expect(levels(shirts.ids["S"])).toMatchObject({ stock: 3 });
  expect(levels(shirts.ids["M"])).toMatchObject({ stock: 2 });
  expect(await stock()).toMatchObject({ stock: 1 });
  expect(await invoice()).toEqual(original);
  const bills = await documents();
  expect(bills).toHaveLength(2);
  const credit = bills[1];
  assert.isDefined(credit);
  const { document } = await shop.staff("invoices.get", { id: credit.id });
  expect(document).toMatchObject({
    kind: "credit_note",
    gross: 6000,
    net: 5000,
    taxes: [{ amount: 1000 }],
    corrects: [{ number: original.number }],
    lines: [
      { detail: "S", quantity: 1, gross: 3000 },
      { detail: "M", quantity: 1, gross: 3000 },
    ],
  });
});

it("retries only the refused balance refund without another credit", async () => {
  const { shop, id, approval, refunds, deposit, balance } = await inspectedShirts();
  const [, second] = await shop.paymentsAtBank();
  assert.isDefined(second);
  shop.setRefundResponse(
    (provider) => (asked) =>
      asked.payment === second.reference
        ? Effect.fail(new ProviderRefused({ message: "Refused" }))
        : provider.refund(asked),
  );
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.settle();
  const [refund] = await refunds();
  expect(refund?.parts).toMatchObject([
    { payment: deposit, state: "confirmed" },
    { payment: balance, state: "refused" },
  ]);
  const part = refund?.parts[1];
  assert.isDefined(part);
  expect((await shop.staff("money.payment", { id: balance })).transfers).toEqual([]);
  shop.setRefundResponse((provider) => provider.refund);
  const retry = { id, refund: part.refund };
  await shop.staff("orders.retry_refund", retry, verified);
  await shop.settle();
  await expect(shop.staff("orders.retry_refund", retry, verified)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await refunds()).toMatchObject([
    { credits: [{ number: "CN-0001" }], parts: [{ state: "confirmed" }, { state: "confirmed" }] },
  ]);
  expect((await shop.refunds()).map((row) => row.minorUnits)).toEqual([3000, 3000]);
  const [, sent] = await shop.refunds();
  assert(sent);
  expect(sent.id).not.toBe(part.refund);
  expect((await shop.staff("money.payment", { id: balance })).transfers).toMatchObject([
    { approval: refund?.approval, refund: part.refund, reference: sent.id, amount: pounds(3000) },
  ]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(2);
});

it("checks goodwill consent against the original payment and leaves all items with the buyer", async () => {
  const { shop, id, show, balance, deposit } = await twoParcels();
  const input = { id, for: { kind: "goodwill", payment: balance, amount: pounds(1000) } } as const;
  const clerk = { staff: { ...mira, permissions: ["orders.read", "orders.edit"] as const } };
  await expect(shop.staff("orders.review_refund", input, clerk)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const { seen, parts } = await shop.staff("orders.review_refund", input, verified);
  expect(parts).toMatchObject([{ payment: balance, amount: pounds(1000) }]);
  const approval = { ...input, seen, once: "late-delivery" };
  await expect(shop.staff("orders.approve_refund", approval, clerk)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    shop.staff(
      "orders.approve_refund",
      { ...approval, for: { ...input.for, payment: deposit } },
      verified,
    ),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.approve_refund", approval, verified);
  await shop.staff("orders.approve_refund", approval, verified);
  await expect(
    shop.staff("orders.approve_refund", { ...approval, once: "stale" }, verified),
  ).rejects.toMatchObject({ code: "condition", earlier: "none" });
  // A second review after a lost answer approves something else under the same key.
  const again = await shop.staff("orders.review_refund", input, verified);
  await expect(
    shop.staff("orders.approve_refund", { ...approval, seen: again.seen }, verified),
  ).rejects.toMatchObject({ code: "condition", earlier: "saved" });
  const refusal = await shop
    .staff("orders.approve_refund", approval, clerk)
    .catch((error) => error);
  expect(refusal).toMatchObject({ code: "not_allowed" });
  expect(refusal.earlier).toBeUndefined();
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1000 }]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    refunded: pounds(1000),
    goodwill: pounds(1000),
    retained: pounds(11000),
    tax: pounds(1833),
  });
  expect(await show()).toMatchObject({
    returns: [],
    lines: [{ withBuyer: 1 }, { withBuyer: 1 }, { withBuyer: 1 }],
  });
  await expect(shop.staff("orders.refunds", { id }, clerk)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([
    {
      amount: pounds(1000),
      tax: pounds(167),
      inspection: null,
      credits: [{ number: "CN-0001" }],
      parts: [{ payment: balance, state: "confirmed" }],
    },
  ]);
});

it("credits only the unrefunded price after goodwill on a returned shirt", async () => {
  const { shop, id, deposit, balance, approval, refunds } = await inspectedShirts();
  const input = { id, for: { kind: "goodwill", payment: deposit, amount: pounds(1000) } } as const;
  const { seen } = await shop.staff("orders.review_refund", input, verified);
  shop.duringNextBankRequest(async () => {
    await shop.staff("orders.approve_refund", { ...input, seen, once: "adjustment" }, verified);
  });
  await expect(shop.staff("orders.approve_refund", approval, verified)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1000 }]);
  expect((await shop.staff("money.payment", { id: balance })).approvals).toEqual([]);
  expect((await shop.staff("money.payment", { id: deposit })).approvals).toMatchObject([
    { amount: pounds(1000) },
  ]);
  const review = await shop.staff("orders.review_refund", { id, for: approval.for }, verified);
  expect(review).toMatchObject({
    amount: pounds(5000),
    tax: pounds(833),
    parts: [
      { payment: deposit, amount: pounds(2000) },
      { payment: balance, amount: pounds(3000) },
    ],
  });
  await shop.staff("orders.approve_refund", { ...approval, seen: review.seen }, verified);
  await shop.settle();
  expect(await refunds()).toMatchObject([
    { credits: [{ number: "CN-0001" }], amount: pounds(1000) },
    { credits: [{ number: "CN-0002" }], amount: pounds(5000) },
  ]);
  const documents = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(documents).toMatchObject([
    { kind: "invoice" },
    { gross: pounds(1000) },
    { gross: pounds(5000) },
  ]);
});

async function paidPair() {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 5000 });
  const shirt = await addProduct(shop, { sizes: { S: [6003, 2], L: [6003, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirt.ids["S"] ?? "", 2);
  const id = await buyer.buy({ delivery: "post" });
  const show = () => shop.staff("orders.get", { order: id });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const { lines, funding } = await show();
  assert.isNotNull(funding);
  const [deposit, balance] = funding.payments;
  assert.isDefined(deposit);
  assert.isDefined(balance);
  const [item] = lines;
  assert.isDefined(item);
  const pieces = { line: item.id, quantity: 1 };
  return { shop, id, show, pieces, deposit, balance, shirt };
}

it("leaves the balance for the shipped shirt after refunding the other one from the shelf", async () => {
  const { shop, id, show, pieces, deposit, balance } = await paidPair();
  const things = [{ ...pieces, restock: true }];
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "shelf",
    from: "shelf",
    things,
    amount: pounds(6003),
  });
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([
    { parts: [{ payment: deposit.id, amount: pounds(6003) }] },
  ]);
  await shop.staff("orders.send", { id, tracking: "only" });
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision: (await show()).revision,
    once: "delivered",
    parcel: 1,
    from: "buyer",
    things,
  });
  const review = await shop.staff(
    "orders.review_refund",
    { id, for: { kind: "return", inspection } },
    verified,
  );
  expect(review.parts).toMatchObject([{ payment: balance.id, amount: pounds(6003) }]);
});

it("uses the first shirt's deposit when the courier has to send it again", async () => {
  const { shop, id, show, pieces, deposit } = await paidPair();
  await shop.staff("orders.send", { id, tracking: "first", items: [pieces] });
  await shop.staff("orders.send", { id, tracking: "second" });
  await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.staff("orders.send", { id, tracking: "again" });
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision: (await show()).revision,
    once: "delivered",
    parcel: 3,
    from: "buyer",
    things: [{ ...pieces, restock: true }],
  });
  const review = await shop.staff(
    "orders.review_refund",
    { id, for: { kind: "return", inspection } },
    verified,
  );
  expect(review.parts).toMatchObject([{ payment: deposit.id, amount: pounds(6003) }]);
});

it.each([1, 2])(
  "refunds both shirts when the lost original arrives late and parcel %i comes back first",
  async (first) => {
    const { shop, id, show, pieces, deposit, balance } = await paidPair();
    await shop.staff("orders.send", { id, tracking: "original", items: [pieces] });
    await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
    await shop.staff("orders.send_again", { id, parcel: 1 });
    await shop.staff("orders.send", { id, tracking: "resend", items: [pieces] });

    for (const parcel of first === 1 ? [1, 2] : [2, 1]) {
      if (parcel === 1) {
        const late = { id, parcel, state: "delivered", at: shop.now() } as const;
        await shop.staff("orders.report", late);
        await shop.staff("orders.report", late);
      }
      const { id: inspection } = await shop.staff("orders.inspect_return", {
        id,
        revision: (await show()).revision,
        once: "shirt-" + parcel,
        parcel,
        from: "buyer",
        things: [{ ...pieces, restock: true }],
      });
      const input = { id, for: { kind: "return", inspection } } as const;
      const review = await shop.staff("orders.review_refund", input, verified);
      expect(review).toMatchObject({
        parts: [{ payment: parcel === 1 ? balance.id : deposit.id, amount: pounds(6003) }],
        tax: pounds(parcel === 1 ? 1000 : 1001),
      });
      const approval = { ...input, seen: review.seen, once: "refund-" + parcel };
      await shop.staff("orders.approve_refund", approval, verified);
      await shop.settle();
      await shop.staff("orders.approve_refund", approval, verified);
    }
    expect((await show()).funding).toMatchObject({ refunded: pounds(12006), retained: pounds(0) });
  },
);

it("credits the receipt and tax that shipped with each shirt even when the second comes back first", async () => {
  const { shop, id, show, pieces, deposit, balance } = await paidPair();
  await shop.staff("orders.send", { id, tracking: "first", items: [pieces] });
  await shop.staff("orders.send", { id, tracking: "second" });
  expect((await show()).tax).toEqual(pounds(2001));
  for (const [parcel, vat] of [
    [2, 1000],
    [1, 1001],
  ] as const) {
    const { revision } = await show();
    const inspection = await shop.staff("orders.inspect_return", {
      id,
      revision,
      once: "shirt-" + parcel,
      parcel,
      from: "buyer",
      things: [{ ...pieces, restock: true }],
    });
    const input = { id, for: { kind: "return", inspection: inspection.id } } as const;
    const review = await shop.staff("orders.review_refund", input, verified);
    expect(review.tax).toEqual(pounds(vat));
    expect(review.parts).toMatchObject([
      { payment: parcel === 2 ? balance.id : deposit.id, amount: pounds(6003) },
    ]);
    await shop.staff(
      "orders.approve_refund",
      { ...input, seen: review.seen, once: "refund-" + parcel },
      verified,
    );
    await shop.settle();
  }
  const docs = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(docs).toMatchObject([
    { net: pounds(10005) },
    { net: pounds(5003) },
    { net: pounds(5002) },
  ]);
});

it("keeps the receipt and tax penny with each sibling exchange", async () => {
  const { shop, id, show, pieces, deposit, balance, shirt } = await paidPair();
  await shop.staff("orders.send", { id, tracking: "first", items: [pieces] });
  await shop.staff("orders.send", { id, tracking: "second" });
  const exchange = async (parcel: number) => {
    const { id: inspection } = await shop.staff("orders.inspect_return", {
      id,
      revision: (await show()).revision,
      once: "shirt-" + parcel,
      from: "buyer",
      parcel,
      things: [{ ...pieces, restock: true }],
    });
    const input = { id, inspection, items: [{ line: pieces.line, variant: shirt.ids["L"] ?? "" }] };
    const { seen } = await shop.staff("orders.review_exchange", input, verified);
    const next = await shop.staff(
      "orders.exchange",
      { ...input, once: "exchange-" + parcel, seen },
      verified,
    );
    await shop.staff("orders.send", { ...next, tracking: "large" });
    const { lines, revision } = await shop.staff("orders.get", { order: next.id });
    const [line] = lines;
    assert.isDefined(line);
    const received = await shop.staff("orders.inspect_return", {
      ...next,
      revision,
      once: "large-" + parcel,
      from: "buyer",
      parcel: 1,
      things: [{ line: line.id, quantity: 1, restock: true }],
    });
    return { ...next, for: { kind: "return", inspection: received.id } } as const;
  };
  const first = await exchange(1);
  const second = await exchange(2);
  for (const [request, payment, tax] of [
    [second, balance.id, 1000],
    [first, deposit.id, 1001],
  ] as const) {
    const review = await shop.staff("orders.review_refund", request, verified);
    expect(review).toMatchObject({ parts: [{ payment, amount: pounds(6003) }], tax: pounds(tax) });
    await shop.staff(
      "orders.approve_refund",
      { ...request, once: "refund-" + payment, seen: review.seen },
      verified,
    );
    await shop.settle();
  }
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { net: pounds(10005) },
    { net: pounds(5003) },
    { net: pounds(5002) },
  ]);
});

it("answers a retry as saved when the first approval commits while the bank keeps the retry waiting", async () => {
  const { shop, id, balance } = await twoParcels();
  const input = { id, for: { kind: "goodwill", payment: balance, amount: pounds(9000) } } as const;
  const { seen } = await shop.staff("orders.review_refund", input, verified);
  const approve = () =>
    shop.staff("orders.approve_refund", { ...input, seen, once: "all" }, verified);
  let first: Promise<{ id: string }> | undefined;
  shop.duringNextBankRequest(async () => {
    first = approve();
    await first;
  });
  expect(await approve()).toEqual({ id: "all" });
  expect(await first).toEqual({ id: "all" });
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([{ amount: pounds(9000) }]);
});
