import assert from "node:assert/strict";

import { test } from "vitest";

import { rate } from "../../src/rules/money.ts";
import { stateOf } from "../../src/rules/order.ts";
import { priceOrder, type Charge, type TaxRule, type Wanted } from "../../src/rules/price.ts";
import type { Promotion } from "../../src/rules/promotions.ts";
import type { Issuer } from "../../src/rules/tax.ts";
import { checkRules } from "./checks.ts";
import { issuers, rates } from "./rates.ts";
import * as shop from "./world.ts";

/* Single cases that went wrong in an earlier design. Each number was worked out by hand. */

const item = (
  id: string,
  unitPrice: number,
  quantity: number,
  taxClass = "standard",
  more: Partial<Wanted> = {},
): Wanted => ({
  id,
  variantId: id,
  productId: id,
  title: id,
  unitPrice,
  quantity,
  onSale: false,
  taxClass,
  tags: [],
  categories: [],
  giftCard: false,
  ...more,
});
const delivery = (amount: number): Charge => ({
  id: "delivery",
  kind: "delivery",
  title: "Delivery",
  amount,
  taxClass: null,
});
const to = (
  issuer: Issuer,
  country: string,
  region: string | null = null,
  more: Partial<TaxRule & { by: "rates" }> = {},
): TaxRule => ({
  by: "rates",
  rates,
  issuer,
  to: { country, region },
  on: "2026-12-20",
  reverseCharge: false,
  ...more,
});
const percentOff = (percent: number): Promotion => ({
  id: "off",
  code: null,
  gives: { percent: rate(percent) },
  on: null,
  fromSubtotal: null,
  withOthers: true,
  withSale: true,
  startsAt: null,
  endsAt: null,
  groups: [],
  uses: null,
  usesEach: null,
});

const open = (stock: { readonly [key: string]: number }) => {
  const world = shop.newWorld();
  for (const [key, units] of Object.entries(stock)) shop.changeStock(world, key, units, "opening");
  return world;
};
const uk = (
  items: readonly Wanted[],
  charges: readonly Charge[] = [],
  promotions: readonly Promotion[] = [],
) => priceOrder({ items, promotions, charges }, to(issuers.tarn, "GB"), true).lines;
const spec = (lines: shop.NewOrder["lines"], more: Partial<shop.NewOrder> = {}): shop.NewOrder => ({
  includesTax: true,
  invoiceWhen: "paid_or_sent",
  sendsUnpaid: false,
  cod: false,
  location: "shelf",
  series: "T",
  day: "2026-12-20",
  lines,
  ...more,
});
const pay = (world: shop.World, orderId: string) => {
  const payment = shop.ask(world, orderId, "online");
  assert.ok(payment && shop.settle(world, payment, true));
};
const send = (
  world: shop.World,
  orderId: string,
  picks: { lineId: string; units: number }[],
  last: "sent" | "delivered" = "delivered",
) => {
  const parcel = shop.pack(world, orderId, picks);
  assert.ok(
    parcel &&
      shop.step(world, parcel, "sent") &&
      (last === "sent" || shop.step(world, parcel, "delivered")),
  );
  return parcel;
};
const back = (
  world: shop.World,
  orderId: string,
  lineId: string,
  more: { wants?: "refund" | "resend" | "exchange"; comesBack?: boolean } = {},
) => {
  const id = shop.requestReturn(world, orderId, {
    wants: more.wants ?? "refund",
    comesBack: more.comesBack ?? true,
    picks: [{ lineId, units: 1 }],
  });
  assert.ok(id && shop.decide(world, id, "approved"));
  return id;
};
const state = (world: shop.World, orderId: string) =>
  stateOf(world.orders.get(orderId)!, shop.moneyOf(world, orderId));

test("money back for a stained shirt that stays, then the good one comes back for its full price", () => {
  const world = open({ "shirt@shelf": 2 });
  const order = shop.place(world, spec(uk([item("shirt", 5_000, 2)])));
  assert.ok(order);
  pay(world, order);
  send(world, order, [{ lineId: "shirt", units: 2 }]);
  back(world, order, "shirt", { comesBack: false });
  assert.equal(world.documents.at(-1)?.gross, 5_000);
  assert.equal(world.orders.get(order)?.lines[0]?.writtenOff, 1);
  const good = back(world, order, "shirt");
  assert.ok(shop.receive(world, good, [{ lineId: "shirt", received: 1, damaged: 0 }]));
  assert.equal(world.documents.at(-1)?.gross, 5_000, "not half of what was left in the pool");
  assert.equal(
    shop.requestReturn(world, order, {
      wants: "refund",
      comesBack: true,
      picks: [{ lineId: "shirt", units: 1 }],
    }),
    false,
    "nothing of it is with the buyer as theirs any more",
  );
  assert.equal(world.onHand.get("shirt@shelf"), 1);
  checkRules(world, new Map());
});

test("a thing that came back for a new one can't come back a second time", () => {
  const world = open({ "shirt@shelf": 3 });
  const order = shop.place(world, spec(uk([item("shirt", 5_000, 1)])));
  assert.ok(order);
  pay(world, order);
  send(world, order, [{ lineId: "shirt", units: 1 }]);
  const claim = back(world, order, "shirt", { wants: "resend" });
  assert.ok(shop.receive(world, claim, [{ lineId: "shirt", received: 1, damaged: 1 }]));
  assert.equal(
    shop.requestReturn(world, order, {
      wants: "refund",
      comesBack: true,
      picks: [{ lineId: "shirt", units: 1 }],
    }),
    false,
  );
  assert.equal(world.documents.length, 1, "the new one is no new sale");
  send(world, order, [{ lineId: "shirt", units: 1 }]);
  assert.deepEqual(
    [world.documents.length, state(world, order).done, world.onHand.get("shirt@shelf")],
    [1, true, 1],
  );
  checkRules(world, new Map());
});

test("a rate that is missing stops the sale, and a discount of everything still taxes the delivery like the goods", () => {
  const typo = priceOrder(
    { items: [item("jacket", 8_400, 1, "standrd")], promotions: [], charges: [delivery(395)] },
    to(issuers.tarn, "GB"),
    true,
  );
  assert.deepEqual(typo.missing, [{ lineId: "jacket", taxClass: "standrd" }]);
  const free = priceOrder(
    {
      items: [item("wellies", 1_800, 2, "zero")],
      promotions: [percentOff(100)],
      charges: [delivery(395)],
    },
    to(issuers.tarn, "GB"),
    true,
  );
  assert.deepEqual(free.lines[1]?.taxes, [{ name: "VAT", ppm: 0, base: 395, amount: 0 }]);
});

test("an export has an issuer and no tax, and UK VAT is charged up to 135 pounds only", () => {
  const quilt = (price: number) =>
    priceOrder(
      { items: [item("quilt", price, 1)], promotions: [], charges: [delivery(1_500)] },
      to(issuers.rangrez, "GB"),
      false,
    );
  assert.deepEqual(
    quilt(30_000).lines.map((line) => [line.noTax, line.taxes.length]),
    [
      ["export", 0],
      ["export", 0],
    ],
  );
  assert.deepEqual(
    quilt(12_000).lines.map((line) => line.taxes[0]?.amount),
    [2_400, 300],
  );
  const toJapan = priceOrder(
    { items: [item("quilt", 30_000, 1)], promotions: [], charges: [] },
    to(issuers.rangrez, "JP"),
    false,
  );
  assert.equal(toJapan.lines[0]?.noTax, "export");
});

test("cash on delivery: the label is fixed when the parcel is packed, whole rupees, and a courier can correct a report", () => {
  const world = open({ "kurta@shelf": 5 });
  const priced = priceOrder(
    {
      items: [item("kurta", 149_900, 1, "garments")],
      promotions: [percentOff(10)],
      charges: [],
      cashUnit: 100,
    },
    to(issuers.rangrez, "IN", "RJ"),
    true,
  );
  assert.equal(priced.totals.total, 134_900, "₹1,349.10 becomes ₹1,349");
  const cod = spec(priced.lines, {
    invoiceWhen: "sent",
    sendsUnpaid: true,
    cod: true,
    cashUnit: 100,
  });
  const order = shop.place(world, cod);
  assert.ok(order);
  const first = shop.pack(world, order, [{ lineId: "kurta", units: 1 }]);
  assert.ok(first && shop.allowance(world, order, "kurta", 10_000));
  assert.deepEqual(
    [world.orders.get(order)?.parcels[0]?.state, world.payments[0]?.state],
    ["cancelled", "closed"],
    "a change takes the labelled parcel apart",
  );
  const parcel = shop.pack(world, order, [{ lineId: "kurta", units: 1 }]);
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "refused"));
  assert.equal(shop.dueNow(world, order), 124_900);
  assert.ok(shop.step(world, parcel, "delivered"), "the courier tried again the next day");
  assert.deepEqual(
    [
      shop.dueNow(world, order),
      world.payments.filter((one) => one.state === "paid").length,
      state(world, order).done,
    ],
    [0, 1, true],
  );
  assert.ok(shop.step(world, parcel, "refused"), "or the report was a mistake");
  assert.equal(shop.dueNow(world, order), 124_900);
  checkRules(world, new Map());
});

test("a credit note names the invoice of its parcel, and a lost piece that is sent again isn't invoiced again", () => {
  const world = open({ "a@shelf": 5, "b@shelf": 5 });
  const lines = priceOrder(
    {
      items: [item("a", 1_000, 3, "garments"), item("b", 2_000, 1, "garments")],
      promotions: [],
      charges: [],
    },
    to(issuers.rangrez, "IN", "RJ"),
    true,
  ).lines;
  const order = shop.place(world, spec(lines, { invoiceWhen: "sent" }));
  assert.ok(order);
  pay(world, order);
  const lost = send(world, order, [{ lineId: "a", units: 1 }], "sent");
  send(world, order, [{ lineId: "b", units: 1 }]);
  assert.ok(shop.step(world, lost, "lost"));
  send(world, order, [{ lineId: "a", units: 1 }]);
  assert.equal(world.documents.length, 2, "one invoice for each parcel that carried something new");
  const returned = back(world, order, "b");
  assert.ok(shop.receive(world, returned, [{ lineId: "b", received: 1, damaged: 0 }]));
  assert.deepEqual(world.documents.at(-1)?.corrects, ["T/I00002"]);
  send(world, order, [{ lineId: "a", units: 2 }]);
  assert.deepEqual(
    world.documents.at(-1)?.lines.map((line) => line.quantity),
    [2],
  );
  checkRules(world, new Map());
});

test("an order of a gift card has nothing to send, and a return that is counted and refunded leaves nothing to press", () => {
  const world = open({ "a@shelf": 1 });
  const card = shop.place(
    world,
    spec(uk([item("card", 5_000, 1, "standard", { giftCard: true })])),
  );
  assert.ok(card);
  pay(world, card);
  assert.deepEqual(state(world, card), {
    payment: "paid",
    fulfilment: "nothing_to_send",
    done: true,
  });
  const order = shop.place(world, spec(uk([item("a", 1_000, 1)])));
  assert.ok(order);
  pay(world, order);
  send(world, order, [{ lineId: "a", units: 1 }]);
  const returned = back(world, order, "a");
  assert.ok(
    shop.receive(world, returned, [{ lineId: "a", received: 1, damaged: 0 }]) &&
      shop.refund(world, order, 1_000, "x"),
  );
  assert.equal(state(world, order).done, true);
});

test("late money: the order is placed short, its code goes over the limit, and a gift card never below zero", () => {
  const world = open({ "a@shelf": 1 });
  world.limits.set("ONCE", 1);
  shop.issueCredit(world, "card", 600);
  const lines = uk([item("a", 1_000, 1)]);
  const slow = shop.draft(
    world,
    spec(lines, { code: "ONCE", card: { account: "card", amount: 600 } }),
  );
  assert.ok(slow);
  const payment = shop.ask(world, slow, "online");
  assert.equal(world.payments[0]?.asked, 400);
  assert.equal(
    shop.draft(world, spec(lines, { code: "ONCE" }), true),
    false,
    "the code is held while somebody pays",
  );
  world.now += shop.HOLD;
  assert.equal(shop.expire(world, slow), false, "a payment that may still arrive keeps the draft");
  const quick = shop.place(
    world,
    spec(lines, { code: "ONCE", card: { account: "card", amount: 500 } }),
  );
  assert.ok(quick && payment && shop.settle(world, payment, true));
  const late = world.orders.get(slow);
  assert.deepEqual(
    [late?.status, late?.number, world.used.get("ONCE"), shop.balanceOf(world, "card")],
    ["placed", "1002", 2, 0],
  );
  assert.equal(shop.dueNow(world, slow), 500, "the card had 100 left, so 500 is still due");
  assert.equal(
    world.documents.filter((one) => one.orderId === slow).length,
    0,
    "and no invoice until it is paid or sent",
  );
  assert.equal(shop.pack(world, slow, [{ lineId: "a", units: 1 }]), false);
  checkRules(world, new Map());
});

test("another size costs what the first one did, and nothing is due while it travels", () => {
  const world = open({ "m@shelf": 1, "l@shelf": 1 });
  const lines = priceOrder(
    {
      items: [item("m", 149_900, 1, "garments", { productId: "kurta" })],
      promotions: [percentOff(10)],
      charges: [],
    },
    to(issuers.rangrez, "IN", "RJ"),
    true,
  ).lines;
  const order = shop.place(world, spec(lines, { invoiceWhen: "sent" }));
  assert.ok(order);
  pay(world, order);
  send(world, order, [{ lineId: "m", units: 1 }]);
  const exchange = back(world, order, "m", { wants: "exchange" });
  const large = shop.sameAgain(world, order, "m", 1, "l");
  assert.ok(large && shop.addLine(world, order, large, false, exchange));
  assert.deepEqual(
    [large.value, shop.dueNow(world, order), state(world, order).payment],
    [134_910, 0, "paid"],
  );
  send(world, order, [{ lineId: large.id, units: 1 }]);
  assert.ok(shop.receive(world, exchange, [{ lineId: "m", received: 1, damaged: 0 }]));
  assert.deepEqual(
    [
      shop.dueNow(world, order),
      state(world, order).done,
      world.documents.map((one) => [one.kind, one.gross]),
    ],
    [
      0,
      true,
      [
        ["invoice", 134_910],
        ["invoice", 134_910],
        ["credit_note", 134_910],
      ],
    ],
  );
  checkRules(world, new Map());
});
