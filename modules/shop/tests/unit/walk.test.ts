import assert from "node:assert/strict";

import { test } from "vitest";

import { kept } from "../../src/rules/books.ts";
import { rate, sum } from "../../src/rules/money.ts";
import { cameBack, isOpen, toSend, unitsIn, type Order } from "../../src/rules/order.ts";
import { priceOrder, type PricedLine, type TaxRule } from "../../src/rules/price.ts";
import type { Promotion } from "../../src/rules/promotions.ts";
import type { Issuer } from "../../src/rules/tax.ts";
import { checkRules, checkStep } from "./checks.ts";
import { issuers, rates } from "./rates.ts";
import * as shop from "./world.ts";

/*
 * Random walks. Buyers, staff, banks, couriers and the clock take steps in any order, and the rules
 * of `checks.ts` are checked after each one. At the end every order is unwound: whatever is left is
 * cancelled or sent back, and all money is returned. Then the documents of each order must add up to
 * nothing, and so must its money.
 */

/** Mulberry32: the same seed gives the same walk. */
function chanceFrom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    upTo: (most: number) => Math.floor(next() * (most + 1)),
    between: (least: number, most: number) => least + Math.floor(next() * (most - least + 1)),
    is: (likely: number) => next() < likely,
    oneOf: <T>(list: readonly T[]): T | undefined => list[Math.floor(next() * list.length)],
  };
}
type Chance = ReturnType<typeof chanceFrom>;

interface Market {
  readonly includesTax: boolean;
  readonly invoiceWhen: Order["invoiceWhen"];
  readonly location: string;
  readonly series: string;
  readonly issuer: Issuer;
  readonly places: readonly { readonly country: string; readonly region: string | null }[];
  readonly classes: readonly string[];
  readonly cod: boolean;
}

const markets: readonly Market[] = [
  {
    includesTax: true,
    invoiceWhen: "sent",
    location: "jaipur",
    series: "RJ",
    issuer: issuers.rangrez,
    places: [
      { country: "IN", region: "RJ" },
      { country: "IN", region: "MH" },
    ],
    classes: ["garments", "standard"],
    cod: true,
  },
  {
    includesTax: true,
    invoiceWhen: "paid_or_sent",
    location: "kendal",
    series: "GB",
    issuer: issuers.tarn,
    places: [
      { country: "GB", region: null },
      { country: "FR", region: null },
    ],
    classes: ["standard", "zero"],
    cod: false,
  },
  {
    includesTax: false,
    invoiceWhen: "paid_or_sent",
    location: "portland",
    series: "US",
    issuer: issuers.fernwood,
    places: [
      { country: "US", region: "WA" },
      { country: "US", region: "ID" },
    ],
    classes: ["standard"],
    cod: false,
  },
  {
    includesTax: false,
    invoiceWhen: "sent",
    location: "portland",
    series: "US2",
    issuer: issuers.fernwood,
    places: [{ country: "US", region: "WA" }],
    classes: ["standard"],
    cod: true,
  },
];

const variants = ["a", "b", "c", "d"];
const CODE = "FIRST3";

const promotionOf = (chance: Chance): Promotion[] => {
  const gives = chance.oneOf<Promotion["gives"] | null>([
    null,
    { percent: rate(chance.between(1, 60)) },
    { percent: rate(12.5) },
    { percent: rate(100) },
    { amount: chance.between(1, 90_000) },
    { buy: 2, get: 1, percentOff: rate(chance.is(0.5) ? 50 : 100) },
    { freeDelivery: true },
  ]);
  return gives
    ? [
        {
          id: "promo",
          code: null,
          gives,
          on: null,
          fromSubtotal: null,
          withOthers: true,
          withSale: true,
          startsAt: null,
          endsAt: null,
          groups: [],
          uses: null,
          usesEach: null,
        },
      ]
    : [];
};

function linesFor(
  chance: Chance,
  market: Market,
  prefix: string,
  count: number,
  withCharges: boolean,
  cashUnit?: number,
): PricedLine[] | null {
  const to = chance.oneOf(market.places) ?? { country: "IN", region: "RJ" };
  const rule: TaxRule = {
    by: "rates",
    rates,
    issuer: market.issuer,
    to,
    on: "2026-12-20",
    reverseCharge: chance.is(0.1),
  };
  const items = Array.from({ length: count }, (_, index) => {
    const variantId = chance.oneOf(variants) ?? "a";
    return {
      id: `${prefix}${index}`,
      variantId,
      productId: variantId,
      title: `Thing ${variantId}`,
      quantity: chance.between(1, 4),
      unitPrice: chance.is(0.2) ? chance.between(1, 99) : chance.between(100, 400_000),
      onSale: chance.is(0.2),
      taxClass: chance.oneOf(market.classes) ?? "standard",
      tags: [],
      categories: [],
      giftCard: chance.is(0.1),
    };
  });
  const charges = withCharges
    ? [
        {
          id: `${prefix}delivery`,
          kind: "delivery" as const,
          title: "Delivery",
          amount: chance.oneOf([0, 395, 7_900, 1_495]) ?? 0,
          taxClass: null,
        },
        ...(market.cod
          ? [
              {
                id: `${prefix}fee`,
                kind: "fee" as const,
                title: "Cash on delivery",
                amount: 4_900,
                taxClass: null,
              },
            ]
          : []),
      ]
    : [];
  const order = { items, promotions: promotionOf(chance), charges };
  const { lines, totals, missing } = priceOrder(
    cashUnit ? { ...order, cashUnit } : order,
    rule,
    market.includesTax,
  );
  if (missing.length) return null;
  // R0. A price is whole: no line below zero, and the totals are the sums of the lines.
  for (const line of lines) {
    const discounts = sum(line.discounts.map((discount) => discount.amount));
    assert.ok(
      line.value >= 0 && line.value <= line.amount - discounts,
      "R0: a line is never below zero or above its amount less its discounts",
    );
    if (line.noTax !== "reverse_charge")
      assert.equal(
        line.value,
        line.amount - discounts,
        "R0: a line is its amount less its discounts",
      );
    if (line.noTax) assert.deepEqual(line.taxes, [], "R0: a line has tax or a reason for none");
    for (const name of new Set(line.taxes.map((tax) => tax.name)))
      assert.ok(
        sum(line.taxes.filter((tax) => tax.name === name).map((tax) => tax.base)) <= line.value,
        "R0: no tax is worked out from more than the line",
      );
  }
  assert.equal(
    totals.subtotal - totals.discount + totals.delivery + totals.fee - totals.taxRemoved,
    sum(lines.map((line) => line.value)),
    "R0: the totals are the lines",
  );
  assert.equal(
    totals.total,
    sum(lines.map((line) => line.value)) +
      (market.includesTax ? 0 : sum(totals.tax.map((tax) => tax.amount))),
    "R0: tax is inside or on top",
  );
  if (cashUnit && market.includesTax && !lines.some((line) => line.noTax === "reverse_charge"))
    assert.ok(
      totals.total % cashUnit === 0 ||
        sum(lines.filter((line) => !line.giftCard).map((line) => line.value)) < cashUnit,
      "R0: a total for cash is a whole number of what the courier takes",
    );
  return lines;
}

const placed = (world: shop.World) =>
  [...world.orders.values()].filter((order) => order.status === "placed");
const drafts = (world: shop.World) =>
  [...world.orders.values()].filter((order) => order.status === "draft");
const parcels = (world: shop.World, ...states: string[]) =>
  [...world.orders.values()].flatMap((order) =>
    order.parcels.filter((parcel) => states.includes(parcel.state)),
  );
const returns = (world: shop.World, state: string) =>
  [...world.orders.values()].flatMap((order) => order.returns.filter((one) => one.state === state));
const items = (order: Order) => order.lines.filter((line) => line.kind === "item");
const orderWith = (world: shop.World, find: (order: Order) => boolean) =>
  [...world.orders.values()].find(find)?.id ?? "";

const kinds = [
  "place",
  "draft",
  "draft",
  "ask",
  "ask",
  "settle",
  "settle",
  "settle",
  "tick",
  "expire",
  "redeem",
  "pack",
  "pack",
  "pack",
  "send",
  "send",
  "send",
  "deliver",
  "deliver",
  "deliver",
  "deliver",
  "hand over",
  "refuse",
  "refuse",
  "corrected",
  "back",
  "back",
  "lose",
  "found",
  "unpack",
  "cancel",
  "return",
  "return",
  "return",
  "claim",
  "claim",
  "decide",
  "decide",
  "decide",
  "receive",
  "receive",
  "receive",
  "exchange",
  "exchange",
  "add",
  "allow",
  "refund",
  "refund",
  "credit",
  "bank",
  "bank",
  "outside",
  "void",
  "goods",
  "count",
] as const;

/** One random step. It returns what happened and to which order, or `null` if the step wasn't allowed. */
function step(
  world: shop.World,
  chance: Chance,
): { readonly what: string; readonly orderId: string } | null {
  const order = chance.oneOf(placed(world));
  const line = order && chance.oneOf(order.lines);
  const what = chance.oneOf(kinds) ?? "place";
  const done = (worked: string | boolean, orderId = order?.id ?? "") =>
    worked === false ? null : { what, orderId };
  const move = (
    states: readonly string[],
    to: "sent" | "delivered" | "refused" | "back" | "lost" | "cancelled",
    restock = true,
  ) => {
    const parcel = chance.oneOf(parcels(world, ...states));
    return done(
      parcel ? shop.step(world, parcel.id, to, restock) : false,
      parcel ? orderWith(world, (one) => one.parcels.includes(parcel)) : "",
    );
  };
  switch (what) {
    case "place":
    case "draft": {
      const market = chance.oneOf(markets) ?? markets[0]!;
      const cod = what === "place" && market.cod && chance.is(0.6);
      const cashUnit = cod && chance.is(0.7) ? 100 : undefined;
      const lines = linesFor(
        chance,
        market,
        `o${world.next}-`,
        chance.between(1, 3),
        true,
        cashUnit,
      );
      if (!lines) return null;
      const total = sum(lines.map((one) => one.value));
      const card =
        what === "draft" && chance.is(0.3)
          ? { account: "gift-card", amount: chance.between(1, Math.max(1, Math.min(total, 5_000))) }
          : undefined;
      const base: shop.NewOrder = {
        includesTax: market.includesTax,
        invoiceWhen: market.invoiceWhen,
        sendsUnpaid: cod || chance.is(0.2),
        cod,
        location: market.location,
        series: market.series,
        day: "2026-12-20",
        lines,
      };
      const cash: shop.NewOrder = cashUnit ? { ...base, cashUnit } : base;
      const coded: shop.NewOrder =
        what === "draft" && chance.is(0.3) ? { ...cash, code: CODE } : cash;
      const spec: shop.NewOrder = card ? { ...coded, card } : coded;
      const id =
        what === "place"
          ? shop.place(world, spec, chance.is(0.1))
          : shop.draft(world, spec, chance.is(0.1));
      return done(id, id || "");
    }
    case "ask": {
      const any = chance.oneOf([...drafts(world), ...placed(world)]);
      return done(
        any ? shop.ask(world, any.id, chance.is(0.7) ? "online" : "bank") : false,
        any?.id,
      );
    }
    case "settle": {
      const payment = chance.oneOf(world.payments.filter((one) => one.state === "unpaid"));
      return done(
        payment ? shop.settle(world, payment.id, chance.is(0.85)) : false,
        payment?.orderId,
      );
    }
    case "tick":
      world.now += chance.between(1, 40);
      return { what, orderId: "" };
    case "expire":
      return done(shop.expire(world, chance.oneOf(drafts(world))?.id ?? ""), "");
    case "redeem":
      return done(
        order ? shop.redeem(world, order.id, "gift-card", chance.between(1, 5_000)) : false,
      );
    case "pack": {
      if (!order) return null;
      const all = chance.is(0.5);
      const picks = items(order).flatMap((one) => {
        const units = all ? toSend(order, one) : chance.upTo(toSend(order, one));
        return units ? [{ lineId: one.id, units }] : [];
      });
      return done(shop.pack(world, order.id, picks) !== false);
    }
    case "send":
      return move(["packed"], "sent");
    case "deliver":
      return move(["sent", "refused"], "delivered");
    case "hand over":
      return move(["packed"], "delivered");
    case "refuse":
      return move(["sent"], "refused");
    case "corrected":
      return move(["delivered"], "refused");
    case "back":
      return move(["refused"], "back", chance.is(0.7));
    case "lose":
      return move(["sent", "refused"], "lost");
    case "found":
      return move(["lost"], "back", chance.is(0.7));
    case "unpack":
      return move(["packed"], "cancelled");
    case "cancel":
      return done(
        order && line ? shop.cancelUnits(world, order.id, line.id, chance.between(1, 3)) : false,
      );
    case "return":
    case "claim": {
      const there = chance.oneOf(
        placed(world).flatMap((one) =>
          items(one)
            .filter(
              (item) =>
                unitsIn(one, item.id, ["sent", "delivered"]) >
                cameBack(one, item.id) + item.writtenOff,
            )
            .map((item) => ({ order: one, line: item })),
        ),
      );
      if (!there) return null;
      const wants =
        what === "claim"
          ? (chance.oneOf(["resend", "refund"] as const) ?? "resend")
          : (chance.oneOf(["refund", "credit", "exchange"] as const) ?? "refund");
      return done(
        shop.requestReturn(world, there.order.id, {
          wants,
          comesBack: what === "return" || chance.is(0.5),
          picks: [{ lineId: there.line.id, units: chance.between(1, 2) }],
        }) !== false,
        there.order.id,
      );
    }
    case "decide":
      return done(
        shop.decide(
          world,
          chance.oneOf([
            ...returns(world, "requested"),
            ...returns(world, "requested"),
            ...returns(world, "approved"),
          ])?.id ?? "",
          chance.oneOf(["approved", "approved", "approved", "refused", "cancelled"] as const) ??
            "approved",
        ),
        "",
      );
    case "receive": {
      const back = chance.oneOf(returns(world, "approved").filter((one) => one.comesBack));
      if (!back) return null;
      return done(
        shop.receive(
          world,
          back.id,
          back.lines.map((one) => {
            const received = chance.is(0.7) ? one.units : chance.upTo(one.units);
            return {
              lineId: one.lineId,
              received,
              damaged: chance.is(0.3) ? chance.upTo(received) : 0,
            };
          }),
        ),
        "",
      );
    }
    case "exchange": {
      const open = placed(world).flatMap((one) =>
        one.returns
          .filter((back) => back.wants === "exchange" && isOpen(back))
          .map((back) => ({ order: one, back })),
      );
      const found = chance.oneOf(open);
      const first = found?.back.lines[0];
      if (!found || !first) return null;
      const other = shop.sameAgain(
        world,
        found.order.id,
        first.lineId,
        first.units,
        chance.oneOf(variants) ?? "a",
      );
      return done(
        other
          ? shop.addLine(
              world,
              found.order.id,
              { ...other, id: `${other.id}-${world.next}` },
              chance.is(0.3),
              found.back.id,
            )
          : false,
        found.order.id,
      );
    }
    case "add": {
      if (!order) return null;
      const market =
        markets.find(
          (one) =>
            one.location === world.facts.get(order.id)?.location &&
            one.includesTax === order.includesTax,
        ) ?? markets[0]!;
      const [added] =
        linesFor(chance, market, `${order.id}-x${order.lines.length}-`, 1, false) ?? [];
      return done(added ? shop.addLine(world, order.id, added, chance.is(0.1)) : false);
    }
    case "allow":
      return done(
        order && line ? shop.allowance(world, order.id, line.id, chance.between(1, 20_000)) : false,
      );
    case "refund":
    case "credit": {
      const all = [...world.orders.values()];
      const any = chance.oneOf(
        chance.is(0.8) ? all.filter((one) => shop.dueNow(world, one.id) < 0) : all,
      );
      if (!any) return null;
      const owedBack = -shop.dueNow(world, any.id);
      const amount = chance.is(0.5) ? owedBack : chance.between(1, Math.max(1, owedBack + 50));
      return done(
        what === "refund"
          ? shop.refund(world, any.id, amount, "gift-card")
          : shop.refundAsCredit(world, any.id, amount, "store-credit"),
        any.id,
      );
    }
    case "bank": {
      const waiting = chance.oneOf(
        world.payments
          .flatMap((payment) => payment.refunds)
          .filter((one) => one.state === "pending"),
      );
      return done(waiting ? shop.settleRefund(world, waiting.id, chance.is(0.8)) : false, "");
    }
    case "outside": {
      const payment = chance.oneOf(world.payments.filter((one) => one.state === "paid"));
      return done(
        payment ? shop.takenOutside(world, payment.id, chance.between(1, payment.paid)) : false,
        "",
      );
    }
    case "void":
      return done(
        shop.voidPayment(
          world,
          chance.oneOf(world.payments.filter((one) => one.state === "paid" && one.way === "bank"))
            ?.id ?? "",
        ),
        "",
      );
    case "goods":
      return done(
        shop.changeStock(
          world,
          `${chance.oneOf(variants)}@${chance.oneOf(markets)?.location}`,
          chance.between(1, 20),
          "received",
        ),
        "",
      );
    case "count":
      return done(
        shop.changeStock(
          world,
          `${chance.oneOf(variants)}@${chance.oneOf(markets)?.location}`,
          -chance.between(1, 5),
          "counted",
        ),
        "",
      );
  }
}

/** Brings every order to its end, and gives every amount back. */
function unwind(world: shop.World, issued: Map<string, string>) {
  const must = (worked: string | boolean, what: string) =>
    assert.notEqual(worked, false, `unwinding: ${what}`);
  for (const payment of world.payments)
    if (payment.state === "unpaid" && payment.way !== "cod")
      must(shop.settle(world, payment.id, false), "close a payment");
  world.now += shop.HOLD;
  for (const { id } of drafts(world)) must(shop.expire(world, id), "delete a draft");
  assert.deepEqual(world.holds, [], "no draft, no hold");
  for (const id of world.orders.keys()) {
    const now = () => world.orders.get(id)!;
    for (const parcel of now().parcels) {
      if (parcel.state === "packed") must(shop.step(world, parcel.id, "cancelled"), "unpack");
      if (parcel.state === "sent") must(shop.step(world, parcel.id, "delivered"), "deliver");
      if (parcel.state === "refused") must(shop.step(world, parcel.id, "back"), "take back");
    }
    for (const one of now().returns.filter(isOpen)) {
      if (one.state === "requested" || one.wants !== "resend")
        must(shop.decide(world, one.id, "cancelled"), "cancel a return");
      else
        must(
          shop.receive(
            world,
            one.id,
            one.lines.map((line) => ({ lineId: line.lineId, received: 0, damaged: 0 })),
          ),
          "close a claim whose thing never came",
        );
    }
    if (now().status !== "placed") continue;
    for (const line of items(now())) {
      const withBuyer = Math.min(
        line.books.billed.units,
        unitsIn(now(), line.id, ["delivered"]) - cameBack(now(), line.id) - line.writtenOff,
      );
      if (withBuyer > 0) {
        const back = shop.requestReturn(world, id, {
          wants: "refund",
          comesBack: true,
          picks: [{ lineId: line.id, units: withBuyer }],
        });
        must(back, "ask for a return");
        if (back)
          must(
            shop.decide(world, back, "approved") &&
              shop.receive(world, back, [{ lineId: line.id, received: withBuyer, damaged: 0 }]),
            "return",
          );
      }
      const left = kept(now().lines.find((one) => one.id === line.id)!.books);
      if (left > 0)
        must(shop.cancelUnits(world, id, line.id, left), `cancel ${left} of ${line.id}`);
    }
    for (const line of now().lines) {
      const value = line.books.unbilled.value + line.books.billed.value;
      if (now().status === "placed" && value > 0)
        must(shop.allowance(world, id, line.id, value), "give a charge back");
    }
    checkRules(world, issued);
    assert.equal(sum(items(now()).map((line) => kept(line.books))), 0, "nothing is kept");
    const documents = world.documents.filter((one) => one.orderId === id);
    const signed = (pick: (document: (typeof documents)[number]) => number) =>
      sum(documents.map((one) => (one.kind === "invoice" ? pick(one) : -pick(one))));
    assert.equal(
      signed((one) => one.gross),
      0,
      `${id}: invoices and credit notes add up to nothing`,
    );
    assert.equal(
      signed((one) => one.net),
      0,
      `${id}: so do their amounts without tax`,
    );
    assert.equal(
      signed((one) => sum(one.tax.map((tax) => tax.amount))),
      0,
      `${id}: and their tax`,
    );
    const owedBack = -shop.dueNow(world, id);
    if (owedBack > 0) must(shop.refund(world, id, owedBack, "store-credit"), "refund the rest");
    for (const refund of world.payments
      .filter((one) => one.orderId === id)
      .flatMap((one) => one.refunds))
      if (refund.state === "pending") shop.settleRefund(world, refund.id, true);
    // A bank that took more than the order was worth leaves a debt of the buyer, never of the shop.
    assert.ok(shop.dueNow(world, id) >= 0, `${id}: the shop owes nothing in the end`);
  }
  checkRules(world, issued);
}

const everything = (world: shop.World) =>
  JSON.stringify([
    [...world.orders.values()],
    world.payments,
    world.holds,
    world.credit,
    world.documents.length,
    [...world.onHand],
  ]);

test("the rules hold after every step of 100 random walks, and every order unwinds to nothing", () => {
  const happened = new Map<string, number>();
  for (let seed = 1; seed <= 100; seed++) {
    const chance = chanceFrom(seed);
    const world = shop.newWorld();
    const issued = new Map<string, string>();
    world.limits.set(CODE, 3);
    shop.issueCredit(world, "gift-card", chance.between(0, 20_000));
    for (const market of markets)
      for (const variant of variants)
        shop.changeStock(world, `${variant}@${market.location}`, chance.between(0, 30), "opening");
    for (let count = 0; count < 220; count++) {
      const before = everything(world);
      const payments = world.payments.length;
      let took: ReturnType<typeof step>;
      try {
        took = step(world, chance);
        checkRules(world, issued);
        checkStep(world, payments);
      } catch (error) {
        throw new Error(
          `Walk ${seed}, step ${count}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (took === null)
        assert.equal(
          everything(world),
          before,
          `Walk ${seed}, step ${count}: R5: a refused step changed something`,
        );
      else happened.set(took.what, (happened.get(took.what) ?? 0) + 1);
    }
    try {
      unwind(world, issued);
    } catch (error) {
      throw new Error(`Walk ${seed}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }
  const rare = [...new Set(kinds)].filter((kind) => (happened.get(kind) ?? 0) < 20);
  assert.deepEqual(
    rare,
    [],
    `every kind of step happened at least 20 times: ${JSON.stringify([...happened])}`,
  );
}, 60_000);
