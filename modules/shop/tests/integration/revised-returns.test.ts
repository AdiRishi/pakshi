import { ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { browserOf } from "../buyer.ts";
import { clothingShop, shippedBeforeIncrease } from "../revised-order.ts";
import { mira, pounds } from "../site.ts";

const verified = { staff: { ...mira, passedSecondStep: true } };

async function reducedCoat() {
  const { shop, coats, medium, large } = await clothingShop();
  const buyer = browserOf(shop, "sophie");
  await buyer.add(medium);
  const id = await buyer.buy({ delivery: "post" });
  const get = () => shop.staff("orders.get", { order: id });
  const { lines, revision, payment } = await get();
  const [coat] = lines;
  assert.isDefined(coat);
  assert.isNotNull(payment);
  await coats.changePrices({ L: 4800 });
  const edit = { id, revision, line: coat.id, variant: large };
  const { reviewed } = await shop.staff("orders.review_revision", edit);
  await shop.staff("orders.apply_revision", { ...edit, reviewed, buyerApproved: true });
  await shop.settle();
  const goodwill = (amount: number) =>
    ({ id, for: { kind: "goodwill", payment, amount: pounds(amount) } }) as const;
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  return { shop, id, buyer, get, coat, goodwill, payment, bills };
}

it("pays a price reduction once and leaves the revised coat fully refundable", async () => {
  const { shop, id, get, coat, goodwill, payment, bills } = await reducedCoat();
  expect((await get()).funding).toMatchObject({ paid: pounds(6395), credit: pounds(1200) });
  const original = await bills();
  expect(original).toMatchObject([
    { kind: "invoice", gross: pounds(6395), net: pounds(5329) },
    { kind: "credit_note", gross: pounds(6000), net: pounds(5000) },
    { kind: "invoice", gross: pounds(4800), net: pounds(4000) },
  ]);
  const input = goodwill(1200);
  const review = await shop.staff("orders.review_refund", input, verified);
  const approve = { ...input, seen: review.seen, once: "price-cut" };
  shop.setRefundResponse(
    (provider) => (asked) =>
      provider
        .refund(asked)
        .pipe(Effect.andThen(new ProviderUnclear({ message: "Lost reply", keyRefused: false }))),
  );
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.settle();
  expect(await bills()).toEqual(original);
  expect(review).toMatchObject({ amount: pounds(1200), creditAmount: pounds(0), tax: pounds(0) });
  const history = () => shop.staff("orders.refunds", { id });
  const [pending] = await history();
  expect(pending).toMatchObject({
    credits: [],
    amount: pounds(1200),
    creditAmount: pounds(0),
    tax: pounds(0),
    parts: [{ payment, state: "pending", amount: pounds(1200) }],
  });
  expect((await get()).funding).toMatchObject({
    credit: pounds(0),
    retained: pounds(6395),
    payments: [{ goingBack: pounds(1200) }],
  });
  const part = pending?.parts[0];
  assert.isDefined(part);
  const check = { id, refund: part.refund };
  await shop.staff("orders.approve_refund", approve, verified);
  await expect(shop.staff("orders.retry_refund", check, verified)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.bankAnswers(false);
  await expect(
    shop.staff("orders.approve_refund", { ...approve, once: "pending-copy" }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await history()).toEqual([pending]);
  await shop.bankAnswers(true);
  await shop.staff("orders.check_refund", check, verified);
  await shop.staff("orders.approve_refund", approve, verified);
  await expect(
    shop.staff("orders.approve_refund", { ...approve, once: "other" }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await history()).toMatchObject([{ credits: [], parts: [{ state: "confirmed" }] }]);
  expect(await get()).toMatchObject({
    tax: pounds(866),
    funding: { retained: pounds(5195), credit: pounds(0), due: pounds(0) },
  });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  expect(await bills()).toEqual(original);

  shop.setRefundResponse((provider) => provider.refund);
  await shop.staff("orders.send", { id, tracking: "COAT" });
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision: (await get()).revision,
    once: "intake",
    from: "buyer",
    parcel: 1,
    things: [{ line: coat.id, quantity: 1, restock: true }],
  });
  const back = { id, for: { kind: "return", inspection } } as const;
  const quote = await shop.staff("orders.review_refund", back, verified);
  expect(quote).toMatchObject({
    amount: pounds(4800),
    creditAmount: pounds(4800),
    tax: pounds(800),
  });
  await shop.staff("orders.approve_refund", { ...back, seen: quote.seen, once: "coat" }, verified);
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1200 }, { minorUnits: 4800 }]);
  expect((await get()).funding).toMatchObject({ retained: pounds(395), due: pounds(0) });
  expect(await bills()).toMatchObject([
    ...original,
    { kind: "credit_note", gross: pounds(4800), net: pounds(4000) },
  ]);
});

it("uses the remaining revision credit before crediting extra goodwill", async () => {
  const { shop, id, buyer, goodwill, bills } = await reducedCoat();
  const first = goodwill(500);
  const { seen } = await shop.staff("orders.review_refund", first, verified);
  await shop.staff("orders.approve_refund", { ...first, seen, once: "partial" }, verified);
  await shop.settle();
  const second = goodwill(1300);
  const review = await shop.staff("orders.review_refund", second, verified);
  expect(review).toMatchObject({
    amount: pounds(1300),
    tax: pounds(100),
    creditAmount: pounds(600),
  });
  await shop.staff(
    "orders.approve_refund",
    { ...second, seen: review.seen, once: "rest" },
    verified,
  );
  await shop.settle();
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([
    { amount: pounds(500), creditAmount: pounds(0), tax: pounds(0), credits: [] },
    {
      amount: pounds(1300),
      creditAmount: pounds(600),
      tax: pounds(100),
      credits: [{ number: "CN-0002" }],
    },
  ]);
  expect((await bills()).slice(3)).toMatchObject([
    { kind: "credit_note", gross: pounds(600), net: pounds(500) },
  ]);
  expect((await buyer.order(id))?.documents).toContainEqual(
    expect.objectContaining({
      number: "CN-0002",
      credit: { amount: pounds(600), tax: pounds(100) },
    }),
  );
});

it("quotes only the coat's remaining £60 after an £18 upgrade refund and preserves the shirts", async () => {
  const { shop, id, buyer, get, sent, change } = await shippedBeforeIncrease();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const { payment } = await get();
  assert.isNotNull(payment);
  const coat = {
    id,
    from: "shelf",
    things: [{ line: change.line, quantity: 1, restock: true }],
  } as const;
  expect(await shop.staff("orders.price_of", coat)).toEqual(pounds(7800));
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    once: "upgrade",
    left,
    seen,
    keep: true,
    amount: pounds(1800),
  });
  await shop.settle();
  const amount = await shop.staff("orders.price_of", coat);
  expect(amount).toEqual(pounds(6000));
  await shop.staff("orders.take_back_and_refund", { ...coat, once: "coat", amount }, verified);
  await shop.settle();
  expect((await get()).funding?.retained).toEqual(pounds(6000));
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1800 }, { minorUnits: 6000 }]);

  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  const things = [{ line: sent.id, quantity: 2, restock: false }];
  expect(await shop.staff("orders.price_of", { id, from: "shelf", things })).toEqual(pounds(6000));
});

it("refunds shipped shirts without releasing the coat or increasing its unpaid revision", async () => {
  const { shop, id, buyer, get, sent, payment, change } = await shippedBeforeIncrease();
  const { revision } = await get();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(1800));
  const things = [{ line: sent.id, quantity: 1, restock: true }];
  const inspection = { id, revision, parcel: 1, from: "buyer", once: "first", things } as const;
  await shop.staff("orders.inspect_return", inspection);
  await shop.staff("orders.inspect_return", inspection);
  const input = { id, for: { kind: "return", inspection: inspection.once } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    amount: pounds(3000),
    tax: pounds(500),
    parts: [{ payment, amount: pounds(3000) }],
  });
  const approve = { ...input, seen: review.seen, once: "first-refund" };
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  expect(await get()).toMatchObject({
    isReleased: false,
    funding: { due: pounds(1800), retained: pounds(9000) },
  });
  await expect(
    shop.staff("orders.take_back", {
      id,
      once: "unsent",
      from: "shelf",
      things: [{ line: change.line, quantity: 1, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });

  const second = { id, from: "buyer", things } as const;
  const amount = await shop.staff("orders.price_of", second);
  expect(amount).toEqual(pounds(3000));
  await shop.staff("orders.take_back_and_refund", { ...second, once: "second", amount }, verified);
  await shop.settle();
  await expect(shop.staff("orders.take_back", { ...second, once: "third" })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await buyer.order(id)).toMatchObject({
    toPay: link,
    due: pounds(1800),
    refunded: pounds(6000),
  });
  await expect(shop.staff("orders.send", { id, tracking: "COAT" })).rejects.toMatchObject({
    code: "condition",
  });
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  await shop.staff("orders.send", { id, tracking: "COAT" });
  expect(await get()).toMatchObject({
    funding: { due: pounds(0), retained: pounds(7800) },
    parcels: [{ tracking: "SHIRTS" }, { tracking: "COAT" }],
  });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 3000 }]);
});

it.each(["inspection", "cancellation"])(
  "refunds a failed delivery by %s while the next parcel awaits a revision payment",
  async (path) => {
    const { shop, id, get, sent, payment } = await shippedBeforeIncrease();
    const things = [{ line: sent.id, quantity: 2, restock: true }];
    if (path === "cancellation") {
      await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
      const amount = await shop.staff("orders.price_of", { id, from: "shelf", things });
      const cancel = { id, parcel: 1, once: "carrier", amount };
      await shop.staff("orders.cancel_parcel_and_refund", cancel, verified);
      await shop.staff("orders.cancel_parcel_and_refund", cancel, verified);
    } else {
      await shop.staff("orders.report", { id, parcel: 1, state: "back" });
      await shop.staff("orders.inspect_return", {
        id,
        revision: (await get()).revision,
        once: "back",
        from: "carrier",
        parcel: 1,
        things,
      });
      const input = { id, for: { kind: "return", inspection: "back" } } as const;
      const review = await shop.staff("orders.review_refund", input, verified);
      await shop.staff(
        "orders.approve_refund",
        { ...input, once: "carrier", seen: review.seen },
        verified,
      );
    }
    await shop.settle();
    expect(await shop.staff("orders.refunds", { id })).toMatchObject([
      { parts: [{ payment, amount: pounds(6000) }] },
    ]);
    expect(await shop.refunds()).toMatchObject([{ minorUnits: 6000 }]);
    expect(await get()).toMatchObject({
      isReleased: false,
      funding: { due: pounds(1800), retained: pounds(6000) },
      returns: [{ from: "carrier", resolution: "refund" }],
    });
    await expect(shop.staff("orders.send", { id, tracking: "COAT" })).rejects.toMatchObject({
      code: "condition",
    });
  },
);

async function reducedOrder(tender: "single" | "split") {
  const { shop, coats, place } = await clothingShop();
  if (tender === "split") await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const order = await place("sophie");
  const { id, change, get } = order;
  await coats.changePrices({ L: 4800 });
  const { reviewed } = await shop.staff("orders.review_revision", change);
  await shop.staff("orders.apply_revision", { ...change, reviewed, buyerApproved: true });
  await shop.settle();
  const { funding, personId } = await get();
  assert.isNotNull(funding);
  assert.isNotNull(personId);
  const goodwill = (payment: string) =>
    ({ id, for: { kind: "goodwill", payment, amount: pounds(1200) } }) as const;
  return { ...order, shop, goodwill, person: personId, payments: funding.payments };
}

async function reducedSplitOrder() {
  const order = await reducedOrder("split");
  const [deposit, balance] = order.payments;
  assert.isDefined(deposit);
  assert.isDefined(balance);
  return { ...order, deposit: deposit.id, balance: balance.id };
}

it.each(["payment page", "provider dashboard"])(
  "clears the outstanding credit when the %s refunds the price reduction",
  async (channel) => {
    const { shop, id, payment, buyer, get, person, goodwill } = await reducedOrder("single");
    assert.isNotNull(payment);
    const input = goodwill(payment);
    const { seen } = await shop.staff("orders.review_refund", input, verified);
    const original = await shop.staff("invoices.about", { source: "shop", sourceId: id });
    if (channel === "payment page") {
      const check = await shop.staff("money.prepare_refund", { payment, left: null });
      const request = {
        payment,
        left: check.left,
        seen: check.seen,
        keep: true,
        amount: pounds(1200),
        once: "reduction",
      };
      await shop.staff("money.refund", request);
    } else {
      const [receipt] = await shop.paymentsAtBank();
      assert.isDefined(receipt);
      await shop.dashboardRefund(receipt.reference, 1200);
      await shop.compareWithBank();
    }
    expect((await get()).funding).toMatchObject({
      credit: pounds(0),
      goingBack: pounds(channel === "payment page" ? 1200 : 0),
    });
    await shop.settle();
    const summary = { credit: pounds(0), refunded: pounds(1200), retained: pounds(10800) };
    expect((await get()).funding).toMatchObject({
      ...summary,
      payments: [{ id: payment, credit: pounds(0) }],
    });
    expect(await shop.staff("orders.funding", { id })).toMatchObject(summary);
    expect(
      (await shop.staff("orders.list", { show: "all", search: null, cursor: null })).items,
    ).toMatchObject([{ id, funding: summary }]);
    expect((await shop.staff("orders.history", { person })).orders).toMatchObject([
      { id, funding: summary },
    ]);
    expect(await buyer.order(id)).toMatchObject(summary);
    await expect(
      shop.staff("orders.approve_refund", { ...input, seen, once: "again" }, verified),
    ).rejects.toMatchObject({ code: "condition" });
    expect(await shop.staff("orders.review_refund", input, verified)).toMatchObject({
      creditAmount: pounds(1200),
      tax: pounds(200),
    });
    expect(await shop.refunds()).toMatchObject([{ minorUnits: 1200 }]);
    expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toEqual(original);
  },
);

it("keeps a shirt refund separate from a partial dashboard refund on the same receipt", async () => {
  const { shop, id, get, sent, buyer } = await reducedOrder("single");
  const [receipt] = await shop.paymentsAtBank();
  assert.isDefined(receipt);
  await shop.dashboardRefund(receipt.reference, 500);
  await shop.compareWithBank();
  await shop.staff("orders.inspect_return", {
    id,
    revision: (await get()).revision,
    from: "buyer",
    once: "shirt",
    parcel: 1,
    things: [{ line: sent.id, quantity: 1, restock: true }],
  });
  const input = { id, for: { kind: "return", inspection: "shirt" } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    amount: pounds(3000),
    creditAmount: pounds(3000),
    tax: pounds(500),
  });
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "shirt-money" },
    verified,
  );
  expect((await get()).funding).toMatchObject({ credit: pounds(700), goingBack: pounds(3000) });
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({ credit: pounds(700), refunded: pounds(3500) });
});

it("restores only the reversed amount on the balance after a dispute and dashboard refunds", async () => {
  const { shop, get, goodwill, balance } = await reducedSplitOrder();
  const [first, second] = await shop.paymentsAtBank();
  assert.isDefined(first);
  assert.isDefined(second);
  await shop.dashboardRefund(first.reference, 800);
  await shop.dashboardRefund(second.reference, 500);
  await shop.compareWithBank();
  expect((await get()).funding).toMatchObject({ credit: pounds(700), refunded: pounds(1300) });
  await shop.dispute(second.reference, 300);
  await shop.compareWithBank();
  expect((await get()).funding).toMatchObject({ credit: pounds(400), disputed: pounds(300) });
  const dispute = (await shop.refunds()).find((one) => one.why === "dispute");
  assert.isDefined(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  expect((await get()).funding).toMatchObject({
    credit: pounds(700),
    disputed: pounds(0),
    payments: [{ credit: pounds(0) }, { id: balance, credit: pounds(700) }],
  });
  const input = goodwill(balance);
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    amount: pounds(1200),
    creditAmount: pounds(500),
    tax: pounds(83),
  });
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "balance" },
    verified,
  );
  await shop.settle();
  expect((await get()).funding).toMatchObject({ credit: pounds(0), refunded: pounds(2500) });
});

it("requires the balance receipt for a coat credit rather than reducing shirt VAT on the deposit", async () => {
  const { shop, id, deposit, balance, goodwill, get } = await reducedSplitOrder();
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const before = await bills();
  await expect(
    shop.staff("orders.review_refund", goodwill(deposit), verified),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await get()).funding).toMatchObject({
    credit: pounds(1200),
    payments: [
      { id: deposit, credit: pounds(0) },
      { id: balance, credit: pounds(1200) },
    ],
  });
  const review = await shop.staff("orders.review_refund", goodwill(balance), verified);
  expect(review).toMatchObject({
    creditAmount: pounds(0),
    tax: pounds(0),
    parts: [{ payment: balance, amount: pounds(1200) }],
  });
  const confirmation = { once: "credit", seen: review.seen };
  await expect(
    shop.staff("orders.approve_refund", { ...goodwill(deposit), ...confirmation }, verified),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.refunds()).toEqual([]);
  await shop.staff("orders.approve_refund", { ...goodwill(balance), ...confirmation }, verified);
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([
    { payment: (await shop.paymentsAtBank())[1]?.reference, minorUnits: 1200 },
  ]);
  expect(await bills()).toEqual(before);
  expect(await get()).toMatchObject({
    tax: pounds(1800),
    funding: { retained: pounds(10800), due: pounds(0), credit: pounds(0) },
  });
});

it("preserves the balance credit through a pending shirt refund and pays it once", async () => {
  const { shop, id, buyer, get, sent, deposit, balance, person, goodwill } =
    await reducedSplitOrder();
  await shop.staff("orders.inspect_return", {
    id,
    once: "shirt",
    from: "buyer",
    revision: (await get()).revision,
    parcel: 1,
    things: [{ line: sent.id, quantity: 1, restock: true }],
  });
  const input = { id, for: { kind: "return", inspection: "shirt" } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({
    creditAmount: pounds(3000),
    tax: pounds(500),
    parts: [{ payment: deposit, amount: pounds(3000) }],
  });
  shop.setRefundResponse(
    (provider) => (asked) =>
      provider
        .refund(asked)
        .pipe(Effect.andThen(new ProviderUnclear({ message: "Lost reply", keyRefused: false }))),
  );
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "shirt-money" },
    verified,
  );
  await shop.settle();
  const checkCredit = async (goingBack: number, retained: number) => {
    const summary = {
      credit: pounds(1200),
      due: pounds(0),
      goingBack: pounds(goingBack),
      retained: pounds(retained),
    };
    expect((await get()).funding).toMatchObject(summary);
    expect(
      await shop.staff("orders.funding", { id }, { actor: "business", staff: null }),
    ).toMatchObject({
      ...summary,
      payments: [
        { id: deposit, credit: pounds(0) },
        { id: balance, credit: pounds(1200) },
      ],
    });
    expect(
      (await shop.staff("orders.list", { show: "all", search: null, cursor: null })).items,
    ).toMatchObject([{ id, funding: summary }]);
    expect((await shop.staff("orders.history", { person })).orders).toMatchObject([
      { id, funding: summary },
    ]);
    expect(await buyer.order(id)).toMatchObject({ ...summary, toPay: null });
  };
  await checkCredit(3000, 12000);
  const [pending] = await shop.staff("orders.refunds", { id });
  const part = pending?.parts[0];
  assert.isDefined(part);
  await shop.staff("orders.check_refund", { id, refund: part.refund }, verified);
  await checkCredit(0, 9000);
  shop.setRefundResponse((provider) => provider.refund);
  const { seen, tax, creditAmount } = await shop.staff(
    "orders.review_refund",
    goodwill(balance),
    verified,
  );
  expect({ tax, creditAmount }).toEqual({ tax: pounds(0), creditAmount: pounds(0) });
  await shop.staff(
    "orders.approve_refund",
    { ...goodwill(balance), seen, once: "credit" },
    verified,
  );
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({
    credit: pounds(0),
    retained: pounds(7800),
    refunded: pounds(4200),
    toPay: null,
  });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { gross: pounds(12000) },
    { gross: pounds(6000) },
    { gross: pounds(4800) },
    { gross: pounds(3000), net: pounds(2500) },
  ]);
});

it.each([0, 500, 1200])(
  "includes only unpaid price credit on a failed delivery after refunding %i pence",
  async (prior) => {
    const { shop, id, get, buyer, bills, goodwill, coat } = await reducedCoat();
    if (prior) {
      const earlier = goodwill(prior);
      const { seen } = await shop.staff("orders.review_refund", earlier, verified);
      await shop.staff("orders.approve_refund", { ...earlier, seen, once: "prior" }, verified);
      await shop.settle();
    }
    await shop.staff("orders.send", { id, tracking: "COAT" });
    await shop.staff("orders.report", { id, parcel: 1, state: "back" });
    await shop.staff("orders.inspect_return", {
      id,
      once: "back",
      revision: (await get()).revision,
      from: "carrier",
      parcel: 1,
      things: [{ line: coat.id, quantity: 1, restock: true }],
    });
    const input = { id, for: { kind: "return", inspection: "back" } } as const;
    const review = await shop.staff("orders.review_refund", input, verified);
    expect(review).toMatchObject({
      amount: pounds(6395 - prior),
      creditAmount: pounds(5195),
      tax: pounds(866),
    });
    shop.setRefundResponse(
      (provider) => (asked) =>
        provider
          .refund(asked)
          .pipe(Effect.andThen(new ProviderUnclear({ message: "Lost reply", keyRefused: false }))),
    );
    const approval = { ...input, seen: review.seen, once: "carrier" };
    await shop.staff("orders.approve_refund", approval, verified);
    await shop.settle();
    expect((await get()).funding).toMatchObject({
      credit: pounds(0),
      due: pounds(0),
      goingBack: pounds(6395 - prior),
    });
    await shop.staff("orders.approve_refund", approval, verified);
    const pending = (await shop.staff("orders.refunds", { id })).at(-1);
    const part = pending?.parts[0];
    assert.isDefined(part);
    await expect(
      shop.staff("orders.retry_refund", { id, refund: part.refund }, verified),
    ).rejects.toMatchObject({ code: "condition" });
    await shop.staff("orders.check_refund", { id, refund: part.refund }, verified);
    await shop.staff("orders.approve_refund", approval, verified);
    expect(await buyer.order(id)).toMatchObject({
      status: "cancelled",
      refunded: pounds(6395),
      retained: pounds(0),
      goingBack: pounds(0),
      credit: pounds(0),
      toPay: null,
    });
    expect((await shop.refunds()).map((r) => r.minorUnits)).toEqual(
      prior ? [prior, 6395 - prior] : [6395],
    );
    expect(await bills()).toMatchObject([
      { gross: pounds(6395) },
      { gross: pounds(6000) },
      { gross: pounds(4800) },
      { kind: "credit_note", gross: pounds(5195), net: pounds(4329) },
    ]);
  },
);

it("uses the outstanding price credit before crediting a partial cancellation", async () => {
  const { shop, id, payment, bills } = await reducedCoat();
  const original = await bills();
  const refund = async (amount: number, keep: boolean) => {
    const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
    await shop.staff("money.refund", {
      payment,
      amount: pounds(amount),
      keep,
      left,
      seen,
      once: String(amount),
    });
    await shop.settle();
  };
  await refund(500, false);
  await refund(700, true);
  expect(await bills()).toEqual(original);
  await refund(600, true);
  expect(
    await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
  ).toMatchObject({
    invoiced: pounds(11195),
    credited: pounds(6600),
    retained: pounds(4595),
    refunded: pounds(1800),
  });
});

it("credits the remaining lines once when a carrier return follows a partial payment page refund", async () => {
  const { shop, id, get, payment, coat } = await reducedCoat();
  await shop.staff("orders.send", { id, tracking: "COAT" });
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  await shop.staff("orders.inspect_return", {
    id,
    once: "back",
    revision: (await get()).revision,
    from: "carrier",
    parcel: 1,
    things: [{ line: coat.id, quantity: 1, restock: true }],
  });
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    amount: pounds(1800),
    keep: true,
    left,
    seen,
    once: "partial",
  });
  await shop.settle();
  expect(
    await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
  ).toMatchObject({
    invoiced: pounds(11195),
    credited: pounds(6600),
    retained: pounds(4595),
    refunded: pounds(1800),
  });

  const input = { id, for: { kind: "return", inspection: "back" } } as const;
  const review = await shop.staff("orders.review_refund", input, verified);
  const approve = { ...input, seen: review.seen, once: "remaining" };
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.staff("orders.approve_refund", approve, verified);
  await shop.settle();
  expect(review).toMatchObject({
    amount: pounds(4595),
    creditAmount: pounds(4595),
    tax: pounds(766),
  });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 1800 }, { minorUnits: 4595 }]);
  expect(
    await shop.staff("shop.sales", { order: id, from: 0, until: shop.now() + 1 }),
  ).toMatchObject({
    invoiced: pounds(11195),
    credited: pounds(11195),
    tax: pounds(0),
    retained: pounds(0),
    refunded: pounds(6395),
  });
});
