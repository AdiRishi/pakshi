import { ProviderRefused } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { shippedBeforeIncrease } from "../revised-order.ts";
import { day, mira, openShop, pounds } from "../site.ts";
import { twoParcels } from "../split-order.ts";

const business = { actor: "business", staff: null } as const;
const manager = { staff: { ...mira, passedSecondStep: true } };

async function inspectedShirts(count = 2) {
  const original = await twoParcels();
  const { shop, id, show, shirts } = original;
  const things = original.things.slice(0, count);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision: (await show()).revision,
    once: crypto.randomUUID(),
    from: "buyer",
    parcel: 1,
    things,
  });
  const variant = shirts.ids["L"] ?? "";
  const select = { id, inspection, items: things.map(({ line }) => ({ line, variant })) };
  const confirm = async () => {
    const review = await shop.staff("orders.review_exchange", select, manager);
    return { ...select, once: crypto.randomUUID(), seen: review.seen };
  };
  return { ...original, select, confirm, variant };
}

it("leaves a return open when tax changes while the bank checks the exchange refund", async () => {
  const { shop, shirts, variant, confirm, show } = await inspectedShirts(1);
  await shirts.changePrices({ L: 2400 });
  const input = await confirm();
  shop.duringNextBankRequest(async () => {
    await shop.staff("taxes.save_rate", {
      country: "GB",
      region: "",
      kind: null,
      from: "2027-01-01",
      parts: [{ name: "VAT", percent: 5 }],
      cheaper: null,
    });
  });
  await expect(shop.staff("orders.exchange", input, manager)).rejects.toMatchObject({
    code: "condition",
  });
  expect((await show()).returns).toMatchObject([{ resolution: null }]);
  expect((await stockOf(shop, shirts.id))(variant)).toEqual({ stock: 2, held: 0, toSend: 0 });
  expect(await shop.refunds()).toEqual([]);
  const { id } = await shop.staff("orders.exchange", await confirm(), manager);
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    lines: [{ value: 0, exchangeValue: 2400, taxes: [{ ppm: 50000, amount: 0 }] }, {}],
  });
});

async function replacementShirts(price: number, count = 1) {
  const original = await inspectedShirts(count);
  const { shop, buyer, shirts, confirm } = original;
  await shirts.changePrices({ L: price });
  const next = await shop.staff("orders.exchange", await confirm(), manager);
  await shop.settle();
  const link = (await buyer.order(next.id))?.toPay;
  if (link) {
    const { bank } = await buyer.agree(link.url);
    assert.isNotNull(bank);
    await shop.pay(bank);
    await buyer.comeBack(link.url);
  }
  return { ...original, next };
}

async function returnedShirt(price: number) {
  const original = await replacementShirts(price);
  const { shop, next } = original;
  const receive = async ({ id }: { id: string }) => {
    await shop.staff("orders.send", { id, tracking: "next" });
    const { lines, revision, funding } = await shop.staff("orders.get", { order: id });
    const [line] = lines;
    assert.isDefined(line);
    const things = [{ line: line.id, quantity: 1, restock: true }];
    const input = {
      id,
      revision,
      from: "buyer",
      parcel: 1,
      once: crypto.randomUUID(),
      things,
    } as const;
    const { id: inspection } = await shop.staff("orders.inspect_return", input);
    return {
      id,
      input,
      line: line.id,
      payment: funding?.payments[0]?.id,
      for: { kind: "return", inspection } as const,
    };
  };
  const returned = await receive(next);
  const request = { ...next, for: returned.for };
  return { ...original, returned, receive, request };
}

it.each([
  { price: 3000, tax: 500 },
  { price: 2400, tax: 400 },
])("refunds a $price pence replacement from the remaining deposit", async ({ price, tax }) => {
  const { shop, deposit, request, show, next, buyer } = await returnedShirt(price);
  const review = await shop.staff("orders.review_refund", request, manager);
  expect(review).toMatchObject({
    amount: pounds(price),
    tax: pounds(tax),
    parts: [{ payment: deposit, amount: pounds(price) }],
  });
  await shop.staff(
    "orders.approve_refund",
    { ...request, once: "refund", seen: review.seen },
    manager,
  );
  await shop.settle();
  expect((await show()).funding).toMatchObject({ retained: pounds(9000), refunded: pounds(3000) });
  expect(await buyer.order(next.id)).toMatchObject({
    total: pounds(0),
    refunded: pounds(0),
    lines: [{ returned: 1 }],
  });
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 1,
    total: pounds(12000),
    refunded: pounds(3000),
    credited: pounds(3000),
    tax: pounds(1500),
  });
});

it("retries only the refused £6 upgrade after the deposit went back", async () => {
  const { shop, id, buyer, next, deposit, request, returned, shirts, variant, show } =
    await returnedShirt(3600);
  const upgrade = returned.payment;
  assert.isDefined(upgrade);
  const review = await shop.staff("orders.review_refund", request, manager);
  expect(review).toMatchObject({
    amount: pounds(3600),
    creditAmount: pounds(3600),
    tax: pounds(600),
    parts: [
      { payment: deposit, amount: pounds(3000) },
      { payment: upgrade, amount: pounds(600) },
    ],
  });
  const approval = { ...request, once: "approve", seen: review.seen };
  const bank = (await shop.paymentsAtBank()).find((payment) => payment.minorUnits === 600);
  assert.isDefined(bank);
  shop.setRefundResponse(
    (provider) => (asked) =>
      asked.payment === bank.reference
        ? Effect.fail(new ProviderRefused({ message: "Refused" }))
        : provider.refund(asked),
  );
  await shop.staff("orders.approve_refund", approval, manager);
  await shop.settle();
  const [refund] = await shop.staff("orders.refunds", next);
  assert.isDefined(refund);
  expect(refund.parts).toMatchObject([
    { payment: deposit, state: "confirmed" },
    { payment: upgrade, state: "refused" },
  ]);
  expect(await buyer.order(id)).toMatchObject({
    refunded: pounds(3000),
    retained: pounds(9000),
    documents: [
      { kind: "invoice" },
      { kind: "credit_note", credit: { amount: pounds(3000), tax: pounds(500) } },
    ],
  });
  expect(await buyer.order(next.id)).toMatchObject({
    total: pounds(600),
    goingBack: pounds(600),
    documents: [
      { kind: "invoice" },
      { kind: "credit_note", credit: { amount: pounds(600), tax: pounds(100) } },
    ],
  });
  const notices = (name: string) =>
    shop.events.filter((one) => one.name === name).map((one) => one.event);
  const original = { approval: refund.approval, payment: { id: deposit }, amount: pounds(3000) };
  const extra = { approval: refund.approval, payment: { id: upgrade }, amount: pounds(600) };
  expect(notices("refund.approved")).toMatchObject([original, extra]);
  expect(notices("refund.succeeded")).toMatchObject([original]);
  const refused = refund.parts[1];
  assert.isDefined(refused);
  shop.setRefundResponse((provider) => provider.refund);
  await shop.staff("orders.retry_refund", { ...next, refund: refused.refund }, manager);
  await shop.settle();
  await shop.staff("orders.inspect_return", returned.input);
  await shop.staff("orders.approve_refund", approval, manager);
  await expect(
    shop.staff("orders.approve_refund", { ...approval, once: "again" }, manager),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  expect((await shop.refunds()).map((row) => row.minorUnits)).toEqual([3000, 600]);
  expect(notices("refund.approved")).toMatchObject([original, extra]);
  expect(notices("refund.succeeded")).toMatchObject([original, extra]);
  expect(await buyer.order(next.id)).toMatchObject({ refunded: pounds(600), goingBack: pounds(0) });
  expect((await stockOf(shop, shirts.id))(variant)).toMatchObject({ stock: 2, toSend: 0 });
  for (const payment of [deposit, upgrade]) {
    expect((await shop.staff("money.payment", { id: payment })).transfers).toMatchObject([
      { approval: refund.approval },
    ]);
  }
  const person = (await show()).personId;
  assert.isNotNull(person);
  const history = await shop.staff("orders.history", { person });
  expect(history.totals).toMatchObject([
    { orders: 2, paid: pounds(12600), refunded: pounds(3600), retained: pounds(9000) },
  ]);
  expect(history.orders.find((order) => order.id === next.id)).toMatchObject({
    returns: [{ resolution: "refund" }],
    refunds: [
      {
        inspection: request.for.inspection,
        credits: [{ amount: pounds(600) }, { amount: pounds(3000) }],
      },
    ],
    funding: { refunded: pounds(600), retained: pounds(0) },
  });
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 2,
    total: pounds(12600),
    credited: pounds(3600),
    refunded: pounds(3600),
    retained: pounds(9000),
    tax: pounds(1500),
  });
});

it("releases both payments when a second upgrade is cancelled before payment", async () => {
  const { shop, shirts, id, next, returned, deposit } = await returnedShirt(3600);
  await shirts.changePrices({ S: 4200 });
  const input = {
    ...next,
    inspection: returned.for.inspection,
    items: [{ line: returned.line, variant: shirts.ids["S"] ?? "" }],
  };
  const review = await shop.staff("orders.review_exchange", input, manager);
  expect(review).toMatchObject({ returned: pounds(3600), difference: pounds(600) });
  const last = await shop.staff(
    "orders.exchange",
    { ...input, seen: review.seen, once: "upgrade" },
    manager,
  );
  await shop.staff("orders.cancel", last, manager);

  assert.isDefined(returned.payment);
  for (const [sale, payment, amount] of [
    [next.id, returned.payment, 600],
    [id, deposit, 3000],
  ] as const) {
    const refund = {
      id: sale,
      for: { kind: "goodwill", payment, amount: pounds(amount) },
    } as const;
    const approval = await shop.staff("orders.review_refund", refund, manager);
    expect(approval.parts).toMatchObject([{ payment, amount: pounds(amount) }]);
    await shop.staff(
      "orders.approve_refund",
      { ...refund, seen: approval.seen, once: crypto.randomUUID() },
      manager,
    );
    await shop.settle();
    await expect(shop.staff("orders.review_refund", refund, manager)).rejects.toMatchObject({
      code: "invalid",
    });
  }
  expect((await shop.refunds()).map((refund) => refund.minorUnits).sort((a, b) => a - b)).toEqual([
    600, 3000,
  ]);
});

it("leaves £24 on a second replacement after returning £12 of a £36 upgrade", async () => {
  const { shop, shirts, next, returned, deposit, receive, show, balance } =
    await returnedShirt(3600);
  await shirts.changePrices({ S: 2400 });
  const input = {
    ...next,
    inspection: returned.for.inspection,
    items: [{ line: returned.line, variant: shirts.ids["S"] ?? "" }],
  };
  const review = await shop.staff("orders.review_exchange", input, manager);
  expect(review).toMatchObject({
    returned: pounds(3600),
    replacement: pounds(2400),
    difference: pounds(-1200),
    parts: [{ payment: deposit, amount: pounds(1200) }],
  });
  const exchange = { ...input, seen: review.seen, once: "cheaper" };
  const last = await shop.staff("orders.exchange", exchange, manager);
  expect(await shop.staff("orders.exchange", exchange, manager)).toEqual(last);
  const { id, for: target } = await receive(last);
  const request = { id, for: target };
  const refund = await shop.staff("orders.review_refund", request, manager);
  expect(refund).toMatchObject({
    amount: pounds(2400),
    tax: pounds(400),
    parts: [
      { payment: deposit, amount: pounds(1800) },
      { payment: returned.payment, amount: pounds(600) },
    ],
  });
  await shop.staff(
    "orders.approve_refund",
    { ...request, seen: refund.seen, once: "final" },
    manager,
  );
  await shop.settle();
  expect((await shop.refunds()).map((row) => row.minorUnits).sort((a, b) => a - b)).toEqual([
    600, 1200, 1800,
  ]);
  expect((await show()).funding?.payments).toMatchObject([
    { id: deposit, retained: pounds(0) },
    { id: balance, retained: pounds(9000) },
  ]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 2,
    retained: pounds(9000),
    credited: pounds(3600),
    tax: pounds(1500),
  });
});

it("leaves the deposit untouched if the upgrade balance changes during approval", async () => {
  const { shop, next, deposit, returned, request } = await returnedShirt(3600);
  const payment = returned.payment;
  assert.isDefined(payment);
  const { seen } = await shop.staff("orders.review_refund", request, manager);
  const goodwill = { ...next, for: { kind: "goodwill", payment, amount: pounds(300) } } as const;
  const adjustment = await shop.staff("orders.review_refund", goodwill, manager);
  shop.duringNextBankRequest(async () => {
    await shop.staff(
      "orders.approve_refund",
      { ...goodwill, seen: adjustment.seen, once: "adjustment" },
      manager,
    );
  });
  await expect(
    shop.staff("orders.approve_refund", { ...request, once: "stale", seen }, manager),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await shop.staff("money.payment", { id: deposit })).approvals).toEqual([]);
  expect((await shop.staff("orders.get", { order: next.id })).returns).toMatchObject([
    { resolution: null },
  ]);
  expect(await shop.staff("orders.review_refund", request, manager)).toMatchObject({
    amount: pounds(3300),
    tax: pounds(550),
    parts: [
      { payment: deposit, amount: pounds(3000) },
      { payment, amount: pounds(300) },
    ],
  });
});

it("blocks a second exchange when the bank disputes its inherited payment", async () => {
  const { shop, shirts, next, returned } = await returnedShirt(3000);
  const input = {
    ...next,
    inspection: returned.for.inspection,
    items: [{ line: returned.line, variant: shirts.ids["S"] ?? "" }],
  };
  const { seen } = await shop.staff("orders.review_exchange", input, manager);
  const [deposit] = await shop.paymentsAtBank();
  assert.isDefined(deposit);
  await shop.dispute(deposit.reference, 500);
  await shop.compareWithBank();
  await expect(
    shop.staff("orders.exchange", { ...input, seen, once: "again" }, manager),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("orders.review_exchange", input, manager)).rejects.toMatchObject({
    code: "condition",
  });
  expect((await shop.staff("orders.get", { order: next.id })).returns).toMatchObject([
    { resolution: null },
  ]);
});

it("carries only the remaining £24 after a £6 goodwill refund before the exchange", async () => {
  const { shop, id, select, deposit, confirm } = await inspectedShirts(1);
  const stale = await confirm();
  const request = { id, for: { kind: "goodwill", payment: deposit, amount: pounds(600) } } as const;
  const { seen } = await shop.staff("orders.review_refund", request, manager);
  await shop.staff("orders.approve_refund", { ...request, once: "goodwill", seen }, manager);
  await expect(shop.staff("orders.exchange", stale, manager)).rejects.toMatchObject({
    code: "condition",
  });
  const review = await shop.staff("orders.review_exchange", select, manager);
  expect(review).toMatchObject({
    returned: pounds(2400),
    replacement: pounds(2400),
    difference: pounds(0),
  });
  const next = await shop.staff(
    "orders.exchange",
    { ...select, seen: review.seen, once: "replace" },
    manager,
  );
  await shop.staff("orders.send", { ...next, tracking: "exchange" });
  const [line] = (await shop.staff("orders.get", { order: next.id })).lines;
  assert.isDefined(line);
  const returned = {
    ...next,
    from: "buyer",
    things: [{ line: line.id, quantity: 1, restock: true }],
  } as const;
  expect(await shop.staff("orders.price_of", returned)).toEqual(pounds(2400));
  await shop.staff(
    "orders.take_back_and_refund",
    { ...returned, amount: pounds(2400), once: "return" },
    manager,
  );
  await shop.settle();
  expect(await shop.staff("orders.refunds", next)).toMatchObject([
    { amount: pounds(2400), tax: pounds(400), parts: [{ payment: deposit, state: "confirmed" }] },
  ]);
});

it("keeps an exchanged shirt's deposit out of goodwill on the original order", async () => {
  const { shop, id, deposit, balance, confirm } = await inspectedShirts(1);
  const next = await shop.staff("orders.exchange", await confirm(), manager);
  const goodwill = (payment: string) =>
    shop.staff(
      "orders.review_refund",
      {
        id,
        for: { kind: "goodwill", payment, amount: pounds(3000) },
      },
      manager,
    );
  await expect(goodwill(deposit)).rejects.toMatchObject({ code: "invalid" });
  expect((await goodwill(balance)).parts).toMatchObject([
    { payment: balance, amount: pounds(3000) },
  ]);
  await shop.staff("orders.send", { ...next, tracking: "larger" });
  await shop.staff("orders.cancel", next, manager);
  await expect(goodwill(deposit)).rejects.toMatchObject({ code: "invalid" });
});

it("leaves the coat's £60 available through a cheaper exchange and refund", async () => {
  const { shop, id, balance, shirts, confirm } = await inspectedShirts();
  await shirts.changePrices({ L: 2400 });
  const replacement = await shop.staff("orders.exchange", await confirm(), manager);
  const review = (amount: number) =>
    shop.staff(
      "orders.review_refund",
      {
        id,
        for: { kind: "goodwill", payment: balance, amount: pounds(amount) },
      },
      manager,
    );
  await expect(review(6001)).rejects.toMatchObject({ code: "invalid" });
  expect((await review(6000)).parts).toMatchObject([{ payment: balance, amount: pounds(6000) }]);
  await shop.staff("orders.send", { ...replacement, tracking: "both" });
  const { lines, revision } = await shop.staff("orders.get", { order: replacement.id });
  const [, medium] = lines;
  assert.isDefined(medium);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    ...replacement,
    revision,
    from: "buyer",
    parcel: 1,
    once: "medium",
    things: [{ line: medium.id, quantity: 1, restock: true }],
  });
  const input = { ...replacement, for: { kind: "return", inspection } } as const;
  const refund = await shop.staff("orders.review_refund", input, manager);
  expect(refund.parts).toMatchObject([{ payment: balance, amount: pounds(2400) }]);
  await shop.staff("orders.approve_refund", { ...input, seen: refund.seen, once: "back" }, manager);
  await expect(review(6001)).rejects.toMatchObject({ code: "invalid" });
  expect((await review(6000)).parts).toMatchObject([{ payment: balance, amount: pounds(6000) }]);
});

it("exchanges both inspected shirts once without billing the buyer again", async () => {
  const { shop, id, buyer, show, select, shirts, variant, deposit, balance } =
    await inspectedShirts();
  const choices = await shop.staff(
    "orders.exchange_choices",
    { id, inspection: select.inspection },
    business,
  );
  expect(
    choices.map((item) => item.variants.find((size) => size.variant === variant)?.price),
  ).toEqual([pounds(3000), pounds(3000)]);
  const refund = { id, for: { kind: "return", inspection: select.inspection } } as const;
  const { seen } = await shop.staff("orders.review_refund", refund, manager);
  const review = await shop.staff("orders.review_exchange", select, business);
  expect(review).toMatchObject({
    returned: pounds(6000),
    replacement: pounds(6000),
    difference: pounds(0),
    parts: [],
  });
  const input = { ...select, once: crypto.randomUUID(), seen: review.seen };
  const result = await shop.staff("orders.exchange", input, business);
  await shop.settle();
  const replacement = result.id;
  expect(await shop.staff("orders.get", { order: replacement })).toMatchObject({
    status: "to_send",
    number: "1002",
    buyer: { email: "asha@home.example" },
    lines: [
      { variant, toSend: 1 },
      { variant, toSend: 1 },
    ],
    funding: { paid: pounds(0), due: pounds(0) },
  });
  const report = await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 });
  expect(report).toMatchObject({
    orders: 1,
    retained: pounds(12000),
    things: [
      { variant, quantity: 2, total: pounds(6000) },
      { title: "Field coat", quantity: 1, total: pounds(6000) },
    ],
  });
  const person = (await show()).personId;
  assert.isNotNull(person);
  expect(await shop.staff("orders.history", { person })).toMatchObject({
    totals: [{ orders: 1, paid: pounds(12000) }],
  });
  expect(await shop.staff("orders.of_people", { people: [person] })).toMatchObject([{ orders: 1 }]);
  expect(
    await shop.staff("shop.sales_over_time", { steps: [0], until: shop.now() + 1 }),
  ).toMatchObject([{ orders: 1, total: pounds(12000) }]);
  const exchanged = await buyer.order(replacement);
  assert.isNotNull(exchanged);
  expect(exchanged).toMatchObject({
    receipts: [],
    total: pounds(0),
    due: pounds(0),
    toPay: null,
  });
  const page = await buyer.get(exchanged.url);
  expect(page.text).toContain("No payment is needed");
  expect(page.text).not.toContain("and your payment");
  const stock = await stockOf(shop, shirts.id);
  expect(stock(shirts.ids["S"])).toMatchObject({ stock: 3 });
  expect(stock(shirts.ids["M"])).toMatchObject({ stock: 2 });
  expect(stock(variant)).toEqual({ stock: 0, toSend: 2, held: 0 });
  await shop.staff("orders.send", { id: replacement, tracking: "larger" });
  expect(await shop.staff("orders.exchange", input, business)).toEqual(result);
  await expect(
    shop.staff("orders.exchange", { ...input, items: input.items.slice(1) }, business),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff("orders.exchange", { ...input, once: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.staff("orders.approve_refund", { ...refund, seen, once: crypto.randomUUID() }, manager),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await show()).toMatchObject({
    number: "1001",
    total: pounds(12000),
    paid: pounds(12000),
    tax: pounds(2000),
    funding: {
      payments: [
        { id: deposit, amount: pounds(3000) },
        { id: balance, amount: pounds(9000) },
      ],
    },
    returns: [{ id: select.inspection, resolution: "exchange" }],
  });
  for (const order of [id, replacement])
    expect(await shop.staff("orders.claims", { id: order })).toMatchObject([
      {
        id: input.once,
        kind: "exchange",
        order: id,
        inspection: select.inspection,
        replacement,
        difference: pounds(0),
      },
    ]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
  expect(await shop.refunds()).toEqual([]);
});

it("reserves the larger shirts but releases them only when the buyer pays the £12 difference", async () => {
  const { shop, id, buyer, shirts, confirm, variant } = await inspectedShirts();
  const stale = await confirm();
  await shirts.changePrices({ L: 3600 });
  await expect(shop.staff("orders.exchange", stale)).rejects.toMatchObject({ code: "condition" });
  const request = await confirm();
  const { id: replacement } = await shop.staff("orders.exchange", request);
  await shop.settle();
  expect((await stockOf(shop, shirts.id))(variant)).toMatchObject({ stock: 0, toSend: 2 });
  await expect(
    shop.staff("orders.send", { id: replacement, tracking: null }),
  ).rejects.toMatchObject({ code: "condition" });
  const next = await buyer.order(replacement);
  const original = await buyer.order(id);
  assert.isNotNull(next);
  assert.isNotNull(original);
  expect(original.exchanges).toEqual([
    { kind: "replacement", number: "1002", difference: pounds(1200), url: next.url },
  ]);
  expect(next.exchanges).toEqual([
    { kind: "original", number: "1001", difference: pounds(1200), url: original.url },
  ]);
  const other = browserOf(shop, "another");
  expect((await buyer.get(original.url)).html).toContain(next.url);
  expect((await other.get(original.url)).html).not.toContain(next.url);
  expect((await other.order(replacement))?.exchanges).toMatchObject([{ url: null }]);
  const link = next.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(1200));
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect(await shop.staff("orders.get", { order: replacement })).toMatchObject({
    status: "to_send",
    total: pounds(1200),
    tax: pounds(200),
    paid: pounds(1200),
  });
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 2,
    retained: pounds(13200),
    things: [{ variant, quantity: 2, total: pounds(7200) }, { total: pounds(6000) }],
  });
  expect(await buyer.order(id)).toMatchObject({
    total: pounds(12000),
    due: pounds(0),
    refunded: pounds(0),
  });
  expect(
    await shop.staff("orders.claims", { id }, { staff: { ...mira, permissions: ["orders.read"] } }),
  ).toMatchObject([{ difference: null }]);
});

it("returns only the £12 difference on a cheaper exchange and protects approval on replay", async () => {
  const { shop, id, shirts, select, deposit, balance } = await inspectedShirts();
  await shirts.changePrices({ L: 2400 });
  const review = await shop.staff("orders.review_exchange", select, manager);
  const request = { ...select, once: crypto.randomUUID(), seen: review.seen };
  expect(review).toMatchObject({
    difference: pounds(-1200),
    parts: [
      { payment: deposit, amount: pounds(600) },
      { payment: balance, amount: pounds(600) },
    ],
  });
  const editor = { staff: { ...mira, permissions: ["orders.edit", "payments.read"] as const } };
  await expect(shop.staff("orders.exchange", request, editor)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const result = await shop.staff("orders.exchange", request, manager);
  await shop.settle();
  await expect(shop.staff("orders.exchange", request, editor)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await shop.staff("orders.exchange", request, manager)).toEqual(result);
  expect(await shop.staff("orders.refunds", { id }, manager)).toMatchObject([
    { inspection: select.inspection, amount: pounds(1200), tax: pounds(200) },
  ]);
  expect((await shop.refunds()).map((row) => row.minorUnits)).toEqual([600, 600]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 1,
    retained: pounds(10800),
    things: [{ quantity: 2, total: pounds(4800) }, { total: pounds(6000) }],
  });
  expect(await shop.staff("orders.get", { order: result.id })).toMatchObject({
    status: "to_send",
    total: pounds(0),
  });
});

it("refunds the discounted price of each replacement after an upgrade offsets a downgrade", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, {
    title: "Shirt",
    sizes: { S: [3000, 3], M: [3000, 1], L: [3600, 2], XL: [1800, 1] },
  });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirts.ids["S"] ?? "", 3);
  await shop.advance(1);
  await buyer.add(shirts.ids["M"] ?? "");
  await addCode(shop, { code: "TEN", takes: { percent: 10 } });
  await buyer.useCode("TEN");
  const id = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.send", { id, tracking: "out" });
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const [small, medium] = lines;
  assert.isDefined(small);
  assert.isDefined(medium);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "return",
    from: "buyer",
    parcel: 1,
    things: [
      { line: small.id, quantity: 2, restock: true },
      { line: medium.id, quantity: 1, restock: true },
    ],
  });
  const selection = {
    id,
    inspection,
    items: [
      { line: small.id, variant: shirts.ids["L"] ?? "" },
      { line: medium.id, variant: shirts.ids["XL"] ?? "" },
    ],
  };
  const { seen } = await shop.staff("orders.review_exchange", selection);
  const replacement = await shop.staff("orders.exchange", { ...selection, seen, once: "sizes" });
  const [large] = (await shop.staff("orders.get", { order: replacement.id })).lines;
  assert.isDefined(large);
  const items = [{ line: large.id, quantity: 1 }];
  await shop.staff("orders.send", { ...replacement, tracking: "one", items });
  await shop.staff("orders.send", { ...replacement, tracking: "larger" });
  const sales = () => shop.staff("shop.sales", { from: 0, until: shop.now() + 1 });
  expect(await sales()).toMatchObject({
    orders: 1,
    retained: pounds(10800),
    things: [
      { variant: shirts.ids["L"], quantity: 2, total: pounds(6600) },
      { variant: shirts.ids["S"], quantity: 1, total: pounds(2700) },
      { variant: shirts.ids["XL"], quantity: 1, total: pounds(1500) },
    ],
  });
  const next = await shop.staff("orders.get", { order: replacement.id });

  await shop.staff("orders.inspect_return", {
    ...replacement,
    revision: next.revision,
    once: "damaged",
    from: "buyer",
    parcel: 2,
    things: [{ line: large.id, quantity: 1, restock: false }],
  });
  expect(await sales()).toMatchObject({
    orders: 1,
    retained: pounds(10800),
    things: [
      { variant: shirts.ids["L"], quantity: 1, total: pounds(3300) },
      { variant: shirts.ids["S"], quantity: 1, total: pounds(2700) },
      { variant: shirts.ids["XL"], quantity: 1, total: pounds(1500) },
    ],
  });
  const request = { ...replacement, for: { kind: "return", inspection: "damaged" } } as const;
  const review = await shop.staff("orders.review_refund", request, manager);
  expect(review).toMatchObject({
    amount: pounds(3300),
    tax: pounds(550),
    parts: [{ amount: pounds(3300) }],
  });
  await shop.staff(
    "orders.approve_refund",
    { ...request, seen: review.seen, once: "damaged-refund" },
    manager,
  );
  await shop.settle();
  expect(await sales()).toMatchObject({
    orders: 1,
    retained: pounds(7500),
    credited: pounds(3300),
    tax: pounds(1250),
  });
  const first = {
    ...replacement,
    from: "buyer",
    things: [{ line: large.id, quantity: 1, restock: true }],
  } as const;
  const amount = await shop.staff("orders.price_of", first);
  expect(amount).toEqual(pounds(3300));
  await shop.staff("orders.take_back_and_refund", { ...first, amount, once: "first" }, manager);
  await shop.settle();
  expect(await sales()).toMatchObject({
    orders: 1,
    retained: pounds(4200),
    credited: pounds(6600),
    tax: pounds(700),
  });
});

it.each([
  { exchange: 3000, revised: 3600, orders: 2, paid: 12600 },
  { exchange: 3600, revised: 3000, orders: 1, paid: 12000 },
])(
  "counts the replacement only if the buyer paid after a revision from $exchange to $revised pence",
  async ({ exchange, revised, orders, paid }) => {
    const { shop, shirts, confirm, buyer } = await inspectedShirts(1);
    await shirts.changePrices({ L: exchange, M: revised });
    const { id } = await shop.staff("orders.exchange", await confirm());
    const {
      revision,
      lines: [shirt],
      personId,
    } = await shop.staff("orders.get", { order: id });
    assert.isDefined(shirt);
    assert.isNotNull(personId);
    const edit = { id, revision, line: shirt.id, variant: shirts.ids["M"] ?? "" };
    const { reviewed } = await shop.staff("orders.review_revision", edit);
    await shop.staff("orders.apply_revision", { ...edit, reviewed, buyerApproved: true });
    const link = (await buyer.order(id))?.toPay;
    expect(link?.amount ?? null).toEqual(revised === 3600 ? pounds(600) : null);
    if (link) {
      const { bank } = await buyer.agree(link.url);
      assert.isNotNull(bank);
      await shop.pay(bank);
      await buyer.comeBack(link.url);
    }
    expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
      orders,
      total: pounds(paid),
    });
    expect(await shop.staff("orders.history", { person: personId })).toMatchObject({
      totals: [{ orders, paid: pounds(paid) }],
    });
    expect(await shop.staff("orders.of_people", { people: [personId] })).toMatchObject([
      { orders },
    ]);
  },
);

it("keeps the inspection open when fewer shirts are available than the buyer needs", async () => {
  const { shop, id, select, show, variant, confirm } = await inspectedShirts();
  const request = await confirm();
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  await expect(shop.staff("orders.review_exchange", select, packer)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(shop.staff("orders.exchange", request, packer)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    shop.staff("orders.review_exchange", { ...select, items: select.items.slice(1) }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("stock.take_out", {
    once: "torn",
    reason: "damaged",
    things: [{ variant, units: 1 }],
  });
  await expect(shop.staff("orders.exchange", request)).rejects.toMatchObject({ code: "full" });
  expect((await show()).returns).toMatchObject([{ resolution: null }]);
  expect(await shop.staff("orders.claims", { id })).toEqual([]);
});

it.each([
  { price: 3000, state: "unsent", bank: [3000], refunded: 3000 },
  { price: 3600, state: "lost", bank: [600, 3000], refunded: 3600 },
  { price: 2400, state: "unsent", bank: [600, 2400], refunded: 3000 },
])(
  "refunds the $state replacement costing $price pence once",
  async ({ price, state, bank, refunded }) => {
    const { shop, next, id, deposit } = await replacementShirts(price);
    if (state === "lost") {
      await shop.staff("orders.send", { ...next, tracking: "missing" });
      await shop.staff("orders.report", { ...next, parcel: 1, state: "lost" });
    }
    expect(await shop.staff("orders.prepare_cancel", next, manager)).toMatchObject({
      left: pounds(price),
    });
    await shop.staff("orders.cancel", next, manager);
    await shop.staff("orders.cancel", next, manager);
    await shop.settle();
    await shop.staff("orders.cancel", next, manager);
    await shop.settle();
    const { status, cancellationApproval } = await shop.staff("orders.get", { order: next.id });
    expect(status).toBe("cancelled");
    assert.isString(cancellationApproval);
    expect((await shop.refunds()).map((row) => row.minorUnits).sort((a, b) => a - b)).toEqual(bank);
    expect((await shop.staff("money.payment", { id: deposit })).approvals).toContainEqual(
      expect.objectContaining({ id: cancellationApproval, amount: pounds(price) }),
    );
    await expect(
      shop.staff(
        "orders.review_refund",
        { id, for: { kind: "goodwill", payment: deposit, amount: pounds(1) } },
        manager,
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
      refunded: pounds(refunded),
      credited: pounds(refunded),
      retained: pounds(9000),
      tax: pounds(1500),
      goodwill: pounds(0),
    });
  },
);

it.each([
  { price: 3000, state: "back", bank: [3000], stock: 2 },
  { price: 3600, state: "lost", bank: [600, 3000], stock: 1 },
] as const)(
  "refunds a replacement in transit before the carrier reports it $state",
  async ({ price, state, bank, stock }) => {
    const { shop, next, shirts, variant } = await replacementShirts(price);
    const available = async () => (await stockOf(shop, shirts.id))(variant)?.stock;
    await shop.staff("orders.send", { ...next, tracking: "out" });
    expect(await shop.staff("orders.prepare_cancel", next, manager)).toMatchObject({
      left: pounds(price),
    });
    await shop.staff("orders.cancel", next, manager);
    await shop.settle();
    expect(await available()).toBe(1);
    expect(await shop.staff("orders.refunds", next)).toMatchObject([
      { amount: pounds(3000), tax: pounds(500), parts: [{ state: "confirmed" }] },
    ]);
    await shop.staff("orders.report", { ...next, parcel: 1, state, unfit: [] });
    await shop.staff("orders.cancel", next, manager);
    await shop.settle();
    expect(await available()).toBe(stock);
    expect((await shop.refunds()).map((row) => row.minorUnits).sort((a, b) => a - b)).toEqual(bank);
  },
);

it("keeps the delivered shirt's share of one receipt when the other shirt arrives after cancellation", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { sizes: { S: [6003, 2], L: [6003, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirts.ids["S"] ?? "", 2);
  const id = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.send", { id, tracking: "pair" });
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const [small] = lines;
  assert.isDefined(small);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "shirts",
    from: "buyer",
    parcel: 1,
    things: [{ line: small.id, quantity: 2, restock: true }],
  });
  const input = { id, inspection, items: [{ line: small.id, variant: shirts.ids["L"] ?? "" }] };
  const { seen } = await shop.staff("orders.review_exchange", input, manager);
  const next = await shop.staff("orders.exchange", { ...input, once: "larger", seen }, manager);
  const show = () => shop.staff("orders.get", { order: next.id });
  const [large] = (await show()).lines;
  assert.isDefined(large);
  const item = { line: large.id, quantity: 1 };
  await shop.staff("orders.send", { ...next, tracking: "first", items: [item] });
  await shop.staff("orders.send", { ...next, tracking: "second" });
  await shop.staff("orders.report", { ...next, parcel: 1, state: "delivered" });
  await shop.staff("orders.cancel", next, manager);
  await shop.settle();
  expect(await shop.staff("orders.refunds", next)).toMatchObject([
    { amount: pounds(6003), tax: pounds(1000) },
  ]);
  await shop.staff("orders.report", { ...next, parcel: 2, state: "delivered" });
  const review = async (parcel: number) => {
    const received = await shop.staff("orders.inspect_return", {
      ...next,
      revision: (await show()).revision,
      once: `return-${parcel}`,
      from: "buyer",
      parcel,
      things: [{ ...item, restock: true }],
    });
    return shop.staff(
      "orders.review_refund",
      {
        ...next,
        for: { kind: "return", inspection: received.id },
      },
      manager,
    );
  };
  await expect(review(2)).rejects.toMatchObject({ code: "invalid" });
  expect(await review(1)).toMatchObject({ amount: pounds(6003), tax: pounds(1001) });
});

it("credits the original invoice and paid upgrade separately before dispatch", async () => {
  const { shop, next, id } = await replacementShirts(3600);
  await shop.staff("orders.cancel", next, manager);
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice" },
    { kind: "credit_note", gross: pounds(3000), net: pounds(2500) },
  ]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: next.id })).toMatchObject([
    { kind: "invoice" },
    { kind: "credit_note", gross: pounds(600), net: pounds(500) },
  ]);
});

it("keeps the delivered replacement's deposit for its return when staff cancel the other shirt", async () => {
  const { shop, next, id, deposit, balance } = await replacementShirts(3000, 2);
  const order = () => shop.staff("orders.get", { order: next.id });
  const [first] = (await order()).lines;
  assert.isDefined(first);
  const item = { line: first.id, quantity: 1 };
  await shop.staff("orders.send", { ...next, tracking: "first", items: [item] });
  await shop.staff("orders.report", { ...next, parcel: 1, state: "delivered" });
  expect(await shop.staff("orders.prepare_cancel", next, manager)).toMatchObject({
    left: pounds(3000),
  });
  await shop.staff("orders.cancel", next, manager);
  await shop.settle();
  expect(await shop.staff("orders.refunds", next)).toMatchObject([
    { amount: pounds(3000), tax: pounds(500), parts: [{ payment: balance }] },
  ]);
  await expect(
    shop.staff(
      "orders.review_refund",
      { id, for: { kind: "goodwill", payment: deposit, amount: pounds(1) } },
      manager,
    ),
  ).rejects.toMatchObject({ code: "invalid" });
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    ...next,
    revision: (await order()).revision,
    once: "later",
    from: "buyer",
    parcel: 1,
    things: [{ ...item, restock: true }],
  });
  const request = { ...next, for: { kind: "return", inspection } } as const;
  const review = await shop.staff("orders.review_refund", request, manager);
  expect(review).toMatchObject({
    amount: pounds(3000),
    tax: pounds(500),
    parts: [{ payment: deposit }],
  });
  await shop.staff(
    "orders.approve_refund",
    { ...request, seen: review.seen, once: "return" },
    manager,
  );
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 3000 }]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    credited: pounds(6000),
    retained: pounds(6000),
    tax: pounds(1000),
  });
});

it("refunds the original £30 once when staff cancel an unpaid £6 upgrade", async () => {
  const { shop, id, shirts, deposit, confirm, show } = await inspectedShirts(1);
  await shirts.changePrices({ L: 3600 });
  const request = await confirm();
  const next = await shop.staff("orders.exchange", request, manager);
  const input = { id, for: { kind: "goodwill", payment: deposit, amount: pounds(3000) } } as const;
  const review = () => shop.staff("orders.review_refund", input, manager);
  await shop.advance(31 * day);
  await shop.settle();
  expect(await shop.staff("orders.get", { order: next.id })).toMatchObject({
    status: "unpaid",
    funding: { due: pounds(600) },
  });
  await expect(review()).rejects.toMatchObject({ code: "invalid" });
  await shop.staff("orders.cancel", next, manager);
  const { seen, parts } = await review();
  expect(parts).toMatchObject([{ payment: deposit, amount: pounds(3000) }]);
  const approval = { ...input, seen, once: "cancelled-upgrade" };
  await shop.staff("orders.approve_refund", approval, manager);
  await shop.staff("orders.cancel", next, manager);
  await shop.staff("orders.approve_refund", approval, manager);
  await expect(review()).rejects.toMatchObject({ code: "invalid" });
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice" },
    { kind: "credit_note", gross: pounds(3000), net: pounds(2500) },
  ]);
  expect((await show()).returns).toMatchObject([{ resolution: "exchange" }]);
  expect(await shop.staff("orders.exchange", request, manager)).toEqual(next);
});

it("keeps an earlier £6 goodwill refund deducted when the upgrade is cancelled", async () => {
  const { shop, id, shirts, deposit, confirm } = await inspectedShirts(1);
  const goodwill = (amount: number) =>
    ({ id, for: { kind: "goodwill", payment: deposit, amount: pounds(amount) } }) as const;
  const input = goodwill(600);
  const { seen } = await shop.staff("orders.review_refund", input, manager);
  await shop.staff("orders.approve_refund", { ...input, seen, once: "adjustment" }, manager);
  await shirts.changePrices({ L: 3600 });
  const next = await shop.staff("orders.exchange", await confirm(), manager);
  await shop.staff("orders.cancel", next, manager);
  await expect(shop.staff("orders.review_refund", goodwill(2401), manager)).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await shop.staff("orders.review_refund", goodwill(2400), manager)).toMatchObject({
    amount: pounds(2400),
    tax: pounds(400),
    parts: [{ payment: deposit, amount: pounds(2400) }],
  });
});

it("preserves the exchange decision when an unpaid upgrade is cancelled and old drafts expire", async () => {
  const { shop, id, shirts, confirm, variant } = await inspectedShirts();
  await shirts.changePrices({ L: 3600 });
  const request = await confirm();
  const next = await shop.staff("orders.exchange", request);
  await shop.staff("orders.cancel", next, manager);
  await shop.advance(31 * day);
  await shop.runJob("shop.tidy", {});
  expect(await shop.staff("orders.exchange", request)).toEqual(next);
  expect(await shop.staff("orders.get", { order: next.id })).toMatchObject({ status: "cancelled" });
  expect(await shop.staff("orders.claims", { id })).toMatchObject([{ replacement: next.id }]);
  expect((await stockOf(shop, shirts.id))(variant)).toMatchObject({ stock: 2, toSend: 0 });
});

it("exchanges a paid shirt while the revised coat still needs payment", async () => {
  const { shop, id, get, shirts, sent } = await shippedBeforeIncrease();
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    parcel: 1,
    from: "buyer",
    revision: (await get()).revision,
    once: crypto.randomUUID(),
    things: [{ line: sent.id, quantity: 1, restock: true }],
  });
  const variant = shirts.ids["L"];
  assert.isDefined(variant);
  const selection = { id, inspection, items: [{ line: sent.id, variant }] };
  const { seen, difference } = await shop.staff("orders.review_exchange", selection);
  expect(difference).toEqual(pounds(0));
  const linked = await shop.staff("orders.exchange", {
    ...selection,
    seen,
    once: crypto.randomUUID(),
  });
  await shop.staff("orders.send", { id: linked.id, tracking: "LARGE" });
  await expect(shop.staff("orders.send", { id, tracking: "COAT" })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await get()).toMatchObject({
    isReleased: false,
    funding: { paid: pounds(12000), due: pounds(1800) },
    returns: [{ resolution: "exchange" }],
  });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }]);
});

it("prevents a dispute on a shipped order from being bypassed with a separate exchange", async () => {
  const { shop, id, confirm, show } = await inspectedShirts();
  const input = await confirm();
  const [deposit] = await shop.paymentsAtBank();
  assert.isDefined(deposit);
  await shop.dispute(deposit.reference, 500);
  await shop.compareWithBank();
  expect((await show()).funding).toMatchObject({ disputed: pounds(500) });
  await expect(shop.staff("orders.exchange", input)).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.claims", { id })).toEqual([]);
  expect((await show()).returns).toMatchObject([{ resolution: null }]);
});

it("recovers a confirmed exchange after a later dispute without reserving twice", async () => {
  const { shop, id, confirm } = await inspectedShirts();
  const input = await confirm();
  const replacement = await shop.staff("orders.exchange", input);
  const [payment] = await shop.paymentsAtBank();
  assert.isDefined(payment);
  await shop.dispute(payment.reference, 500);
  await shop.compareWithBank();
  expect(await shop.staff("orders.exchange", input)).toEqual(replacement);
  expect(await shop.staff("orders.claims", { id })).toMatchObject([
    { replacement: replacement.id },
  ]);
});
