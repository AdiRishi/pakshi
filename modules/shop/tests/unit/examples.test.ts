import assert from "node:assert/strict";

import type { Document } from "@repo/invoices/rules";
import type { TaxEntry } from "@repo/invoices/rules";
import { test } from "vitest";

import { deliveriesFor, type DeliveryOption } from "../../src/rules/delivery.ts";
import { rate } from "../../src/rules/money.ts";
import { stateOf } from "../../src/rules/order.ts";
import {
  discounted,
  priceOrder,
  taxed,
  totalsOf,
  type Charge,
  type TaxRule,
  type Wanted,
} from "../../src/rules/price.ts";
import type { Promotion } from "../../src/rules/promotions.ts";
import { collectsAt, rateFor, type Issuer } from "../../src/rules/tax.ts";
import { checkRules } from "./checks.ts";
import { issuers, rates } from "./rates.ts";
import * as shop from "./world.ts";

/*
 * The worked examples of MONEY.md. Every expected number here was worked out by hand there, in the
 * smallest unit of the currency.
 */

const item = (
  id: string,
  title: string,
  unitPrice: number,
  quantity: number,
  taxClass = "standard",
  tags: readonly string[] = [],
): Wanted => ({
  id,
  variantId: id,
  productId: id,
  title,
  onSale: false,
  unitPrice,
  quantity,
  taxClass,
  tags,
  categories: [],
  giftCard: false,
});

const charge = (kind: Charge["kind"], title: string, amount: number): Charge => ({
  id: kind,
  kind,
  title,
  amount,
  taxClass: null,
});

const promotion = (
  id: string,
  gives: Promotion["gives"],
  more: Partial<Promotion> = {},
): Promotion => ({
  id,
  code: id,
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
  ...more,
});

const byRates = (
  issuer: Issuer,
  country: string,
  region: string | null,
  on = "2026-12-20",
): TaxRule => ({
  by: "rates",
  rates,
  issuer,
  to: { country, region },
  on,
  reverseCharge: false,
});

const amounts = (taxes: readonly TaxEntry[]) =>
  taxes.map((tax) => [tax.name, tax.ppm, tax.base, tax.amount]);

const open = (stock: { readonly [key: string]: number }) => {
  const world = shop.newWorld();
  for (const [key, units] of Object.entries(stock)) shop.changeStock(world, key, units, "opening");
  return world;
};

const last = (world: shop.World, kind: Document["kind"]) => {
  const found = world.documents.findLast((one) => one.kind === kind);
  assert.ok(found, `There is no ${kind}.`);
  return found;
};

const said = (document: Document) => ({
  net: document.net,
  tax: document.tax.map((tax) => [tax.name, tax.ppm, tax.amount]),
  gross: document.gross,
});

const whole = (world: shop.World, orderId: string) =>
  (world.orders.get(orderId)?.lines ?? [])
    .map((line) => ({ lineId: line.id, units: line.quantity }))
    .filter((_, index) => world.orders.get(orderId)?.lines[index]?.kind === "item");

const returnOne = (world: shop.World, orderId: string, lineId: string) => {
  const id = shop.requestReturn(world, orderId, {
    wants: "refund",
    comesBack: true,
    picks: [{ lineId, units: 1 }],
  });
  assert.ok(id);
  assert.ok(shop.decide(world, id, "approved"));
  assert.ok(shop.receive(world, id, [{ lineId, received: 1, damaged: 0 }]));
};

const jaipur: readonly DeliveryOption[] = [
  {
    id: "standard",
    title: "Delivery",
    zone: { countries: ["IN"], regions: {}, postcodes: { except: ["194*", "744101..744304"] } },
    price: { flat: 7_900 },
    freeFrom: 199_900,
    notFor: [],
  },
];

test("India, within Rajasthan: two rates, a code, an invoice when the parcel leaves, one kurta back", () => {
  const items = [
    item("kurta", "Indigo kurta", 149_900, 2, "garments"),
    item("jacket", "Quilted jacket", 349_900, 1, "garments"),
  ];
  const { lines, totals } = priceOrder(
    { items, promotions: [promotion("RANG10", { percent: rate(10) })], charges: [] },
    byRates(issuers.rangrez, "IN", "RJ"),
    true,
  );
  assert.deepEqual(
    lines.map((line) => line.value),
    [269_820, 314_910],
  );
  assert.deepEqual(amounts(lines[0]?.taxes ?? []), [
    ["CGST", 25_000, 269_820, 6_424],
    ["SGST", 25_000, 269_820, 6_424],
  ]);
  assert.deepEqual(amounts(lines[1]?.taxes ?? []), [
    ["CGST", 90_000, 314_910, 24_019],
    ["SGST", 90_000, 314_910, 24_019],
  ]);
  assert.deepEqual(
    { ...totals, tax: totals.tax.map((tax) => tax.amount) },
    {
      subtotal: 649_700,
      discount: 64_970,
      delivery: 0,
      fee: 0,
      taxRemoved: 0,
      tax: [6_424, 6_424, 24_019, 24_019],
      total: 584_730,
    },
  );
  const delivery = deliveriesFor(jaipur, {
    to: { country: "IN", region: "RJ", postcode: "302001" },
    things: [],
    subtotal: 584_730,
  });
  assert.deepEqual(delivery.offered, [{ id: "standard", title: "Delivery", price: 0 }]);

  const world = open({ "kurta@jaipur": 10, "jacket@jaipur": 3 });
  const order = shop.place(world, {
    includesTax: true,
    invoiceWhen: "sent",
    sendsUnpaid: false,
    cod: false,
    location: "jaipur",
    series: "RJ/26-27",
    day: "2026-12-20",
    lines,
  });
  assert.ok(order);
  assert.equal(world.documents.length, 0);
  assert.equal(
    shop.pack(world, order, whole(world, order)),
    false,
    "nothing leaves before the money is there",
  );
  const payment = shop.ask(world, order, "online");
  assert.ok(payment && shop.settle(world, payment, true));
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  assert.equal(last(world, "invoice").number, "RJ/26-27/I00001");
  assert.deepEqual(said(last(world, "invoice")), {
    net: 523_844,
    tax: [
      ["CGST", 25_000, 6_424],
      ["SGST", 25_000, 6_424],
      ["CGST", 90_000, 24_019],
      ["SGST", 90_000, 24_019],
    ],
    gross: 584_730,
  });

  returnOne(world, order, "kurta");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 128_486,
    tax: [
      ["CGST", 25_000, 3_212],
      ["SGST", 25_000, 3_212],
    ],
    gross: 134_910,
  });
  assert.deepEqual(last(world, "credit_note").corrects, ["RJ/26-27/I00001"]);
  assert.equal(shop.dueNow(world, order), -134_910);
  assert.equal(shop.refund(world, order, 134_911, "buyer"), false, "never more than is owed");
  assert.ok(shop.refund(world, order, 134_910, "buyer"));
  assert.equal(shop.dueNow(world, order), 0);
  assert.equal(world.onHand.get("kurta@jaipur"), 9);
  checkRules(world, new Map());
});

test("India, Rajasthan to Maharashtra with cash on delivery: IGST, a delivery and a fee taxed like the goods", () => {
  const items = [
    item("kurta", "Block-print kurta", 129_900, 1, "garments"),
    item("kit", "Gift wrap kit", 44_900, 1),
  ];
  const cart = {
    to: { country: "IN", region: "MH", postcode: "411001" },
    things: [],
    subtotal: 174_800,
  };
  assert.deepEqual(deliveriesFor(jaipur, cart).offered, [
    { id: "standard", title: "Delivery", price: 7_900 },
  ]);
  assert.deepEqual(
    deliveriesFor(jaipur, { ...cart, to: { country: "IN", region: "LA", postcode: "194101" } })
      .offered,
    [],
  );

  const priced = () =>
    priceOrder(
      {
        items,
        promotions: [],
        charges: [charge("delivery", "Delivery", 7_900), charge("fee", "Cash on delivery", 4_900)],
      },
      byRates(issuers.rangrez, "IN", "MH"),
      true,
    );
  const { lines, totals } = priced();
  assert.deepEqual(
    lines.map((line) => amounts(line.taxes)),
    [
      [["IGST", 50_000, 129_900, 6_186]],
      [["IGST", 180_000, 44_900, 6_849]],
      [
        ["IGST", 50_000, 5_871, 280],
        ["IGST", 180_000, 2_029, 310],
      ],
      [
        ["IGST", 50_000, 3_641, 173],
        ["IGST", 180_000, 1_259, 192],
      ],
    ],
  );
  assert.equal(totals.total, 187_600);
  assert.deepEqual(
    totals.tax.map((tax) => [tax.ppm, tax.amount]),
    [
      [50_000, 6_639],
      [180_000, 7_351],
    ],
  );

  const world = open({ "kurta@jaipur": 5, "kit@jaipur": 5 });
  const spec = {
    includesTax: true,
    invoiceWhen: "sent",
    sendsUnpaid: true,
    cod: true,
    location: "jaipur",
    series: "RJ/26-27",
    day: "2026-12-20",
  } as const;
  const order = shop.place(world, { ...spec, lines });
  assert.ok(order);
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent"));
  assert.deepEqual(said(last(world, "invoice")), {
    net: 173_610,
    tax: [
      ["IGST", 50_000, 6_639],
      ["IGST", 180_000, 7_351],
    ],
    gross: 187_600,
  });
  assert.equal(world.orders.get(order)?.parcels[0]?.collect, 187_600);
  assert.equal(shop.dueNow(world, order), 187_600);
  assert.ok(shop.step(world, parcel, "delivered"));
  assert.equal(shop.dueNow(world, order), 0);

  returnOne(world, order, "kit");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 38_051,
    tax: [["IGST", 180_000, 6_849]],
    gross: 44_900,
  });
  assert.ok(shop.refund(world, order, 44_900, "buyer"));
  assert.equal(shop.dueNow(world, order), 0);

  // The second buyer refuses the parcel at the door.
  const refused = shop.place(world, { ...spec, lines: priced().lines });
  assert.ok(refused);
  const sent = shop.pack(world, refused, whole(world, refused));
  assert.ok(
    sent &&
      shop.step(world, sent, "sent") &&
      shop.step(world, sent, "refused") &&
      shop.step(world, sent, "back"),
  );
  assert.equal(world.onHand.get("kurta@jaipur"), 4);
  assert.ok(
    shop.cancelUnits(world, refused, "kurta", 1) && shop.cancelUnits(world, refused, "kit", 1),
  );
  assert.equal(world.orders.get(refused)?.status, "cancelled");
  assert.deepEqual(
    said(last(world, "credit_note")).gross + (world.documents.at(-2)?.gross ?? 0),
    187_600,
    "two credit notes take the whole invoice back",
  );
  assert.equal(shop.dueNow(world, refused), 0);
  checkRules(world, new Map());
});

test("India: the price of a piece decides between 5% and 18%", () => {
  const sale = {
    from: issuers.rangrez,
    ratesOf: { country: "IN", region: null },
    to: { country: "IN", region: "RJ" },
    taxClass: "garments",
    on: "2026-12-20",
    quantity: 1,
    includesTax: true,
  };
  const percent = (value: number) =>
    (rateFor(rates, { ...sale, value })?.parts ?? []).reduce((all, part) => all + part.ppm, 0) /
    10_000;
  assert.equal(percent(262_500), 5, "₹2,625.00 is ₹2,500.00 before 5%");
  assert.equal(percent(262_501), 18);
  assert.equal(percent(244_930), 5, "a jacket of ₹3,499 at 30% off");
  assert.equal(
    rateFor(rates, { ...sale, value: 100_000, on: "2025-09-21" }),
    null,
    "a rate has a first day",
  );
});

test("Mauritius: VAT of 15% in the price, an automatic discount, a bank transfer, one T-shirt back", () => {
  const items = [item("tshirt", "T-shirt", 69_000, 2), item("plush", "Dodo plush", 115_000, 1)];
  const off = promotion("200-off", { amount: 20_000 }, { code: null, fromSubtotal: 200_000 });
  const { lines, totals } = priceOrder(
    { items, promotions: [off], charges: [charge("delivery", "Delivery", 15_000)] },
    byRates(issuers.ravinala, "MU", null),
    true,
  );
  assert.deepEqual(
    lines.map((line) => [line.value, line.taxes[0]?.amount]),
    [
      [127_091, 16_577],
      [105_909, 13_814],
      [15_000, 1_957],
    ],
  );
  assert.deepEqual([totals.total, totals.tax[0]?.amount], [248_000, 32_348]);

  const world = open({ "tshirt@port-louis": 20, "plush@port-louis": 4 });
  const order = shop.place(world, {
    includesTax: true,
    invoiceWhen: "paid_or_sent",
    sendsUnpaid: false,
    cod: false,
    location: "port-louis",
    series: "MU",
    day: "2026-12-20",
    lines,
  });
  assert.ok(order);
  const transfer = shop.ask(world, order, "bank");
  assert.ok(transfer);
  assert.equal(stateOf(world.orders.get(order)!, shop.moneyOf(world, order)).payment, "unpaid");
  assert.equal(
    world.documents.length,
    0,
    "no invoice before anybody has paid or anything has left",
  );
  assert.ok(shop.settle(world, transfer, true));
  assert.deepEqual(said(last(world, "invoice")), {
    net: 215_652,
    tax: [["VAT", 150_000, 32_348]],
    gross: 248_000,
  });
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  returnOne(world, order, "tshirt");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 55_257,
    tax: [["VAT", 150_000, 8_289]],
    gross: 63_546,
  });
  checkRules(world, new Map());
});

test("Australia: GST of a tenth in the price, a gift card and a card, the stove back", () => {
  const items = [item("jacket", "Trail jacket", 18_900, 1), item("stove", "Camp stove", 12_995, 1)];
  const { lines, totals } = priceOrder(
    { items, promotions: [], charges: [charge("delivery", "Express", 1_495)] },
    byRates(issuers.fernwoodAu, "AU", "VIC"),
    true,
  );
  assert.deepEqual(
    lines.map((line) => line.taxes[0]?.amount),
    [1_718, 1_181, 136],
  );
  assert.deepEqual([totals.total, totals.tax[0]?.amount], [33_390, 3_035]);

  const world = open({ "jacket@melbourne": 5, "stove@melbourne": 5 });
  shop.issueCredit(world, "card-7F3K", 5_000);
  const order = shop.place(world, {
    includesTax: true,
    invoiceWhen: "paid_or_sent",
    sendsUnpaid: false,
    cod: false,
    location: "melbourne",
    series: "AU",
    day: "2026-12-20",
    lines,
  });
  assert.ok(order && shop.redeem(world, order, "card-7F3K", 5_000));
  const card = shop.ask(world, order, "online");
  assert.ok(card && shop.settle(world, card, true));
  assert.equal(world.payments[0]?.asked, 28_390);
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  returnOne(world, order, "stove");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 11_814,
    tax: [["GST", 100_000, 1_181]],
    gross: 12_995,
  });
  assert.ok(shop.refund(world, order, 12_995, "card-7F3K"));
  assert.equal(
    shop.refundable(world.payments[0]!),
    15_395,
    "the card gets it back, and the gift card stays used",
  );
  assert.equal(shop.balanceOf(world, "card-7F3K"), 0);
  checkRules(world, new Map());
});

test("The US: tax on top from a tax service for Seattle, a newsletter code, one mug back as store credit", () => {
  const items = [item("jacket", "Trail jacket", 14_900, 1), item("mug", "Titanium mug", 2_450, 2)];
  const before = discounted(
    items,
    [promotion("NEWS15", { percent: rate(15) })],
    [charge("delivery", "Express", 1_200)],
  );
  assert.deepEqual(
    before.map((line) => line.value),
    [12_665, 4_165, 1_200],
  );
  // What the service answered: 10.55% of each line, and of that 6.5 parts in 10.55 for the state.
  const answer = new Map<string, TaxEntry[]>([
    [
      "jacket",
      [
        { name: "WA state", ppm: 65_000, base: 12_665, amount: 823 },
        { name: "Seattle", ppm: 40_500, base: 12_665, amount: 513 },
      ],
    ],
    [
      "mug",
      [
        { name: "WA state", ppm: 65_000, base: 4_165, amount: 270 },
        { name: "Seattle", ppm: 40_500, base: 4_165, amount: 169 },
      ],
    ],
    [
      "delivery",
      [
        { name: "WA state", ppm: 65_000, base: 1_200, amount: 78 },
        { name: "Seattle", ppm: 40_500, base: 1_200, amount: 49 },
      ],
    ],
  ]);
  const { lines, missing } = taxed(before, { by: "service", answer }, false);
  assert.deepEqual(missing, []);
  const totals = totalsOf(lines, false);
  assert.deepEqual(
    [
      totals.subtotal,
      totals.discount,
      totals.delivery,
      totals.tax.map((tax) => tax.amount),
      totals.total,
    ],
    [19_800, 2_970, 1_200, [1_171, 731], 19_932],
  );

  const world = open({ "jacket@portland": 5, "mug@portland": 30 });
  const order = shop.place(world, {
    includesTax: false,
    invoiceWhen: "paid_or_sent",
    sendsUnpaid: false,
    cod: false,
    location: "portland",
    series: "US",
    day: "2026-12-20",
    lines,
  });
  assert.ok(order);
  const card = shop.ask(world, order, "online");
  assert.ok(card && shop.settle(world, card, true));
  assert.deepEqual(said(last(world, "invoice")), {
    net: 18_030,
    tax: [
      ["WA state", 65_000, 1_171],
      ["Seattle", 40_500, 731],
    ],
    gross: 19_932,
  });
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  returnOne(world, order, "mug");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 2_083,
    tax: [
      ["WA state", 65_000, 135],
      ["Seattle", 40_500, 85],
    ],
    gross: 2_303,
  });
  assert.ok(shop.refundAsCredit(world, order, 2_303, "customer-ana"));
  assert.equal(shop.balanceOf(world, "customer-ana"), 2_303);
  assert.equal(shop.dueNow(world, order), 0);

  assert.equal(
    collectsAt(issuers.fernwood, { country: "US", region: "ID" }, 1_000),
    "not_registered",
    "no registration in Idaho, so no tax is collected there",
  );
  const seattle = {
    from: issuers.fernwood,
    ratesOf: { country: "US", region: "WA" },
    to: { country: "US", region: "WA" },
    taxClass: "standard",
    value: 1_000,
    quantity: 1,
    includesTax: false,
  };
  assert.equal(rateFor(rates, { ...seattle, on: "2026-12-31" })?.parts.length, 2);
  assert.equal(
    rateFor(rates, { ...seattle, on: "2027-01-01" }),
    null,
    "the rate of the next quarter is another row",
  );
  checkRules(world, new Map());
});

test("The UK: VAT of 20% beside zero-rated children's boots, a delivery in two parts, money back for a late parcel", () => {
  const items = [
    item("jacket", "Waterproof jacket", 8_400, 1),
    item("wellies", "Child's wellies", 1_800, 2, "zero"),
  ];
  const { lines, totals } = priceOrder(
    { items, promotions: [], charges: [charge("delivery", "Royal Mail Tracked 48", 395)] },
    byRates(issuers.tarn, "GB", null),
    true,
  );
  assert.deepEqual(
    lines.map((line) => amounts(line.taxes)),
    [
      [["VAT", 200_000, 8_400, 1_400]],
      [["VAT", 0, 3_600, 0]],
      [
        ["VAT", 200_000, 277, 46],
        ["VAT", 0, 118, 0],
      ],
    ],
  );
  assert.deepEqual(
    [totals.total, amounts(totals.tax)],
    [
      12_395,
      [
        ["VAT", 200_000, 8_677, 1_446],
        ["VAT", 0, 3_718, 0],
      ],
    ],
  );

  const world = open({ "jacket@kendal": 5, "wellies@kendal": 8 });
  const order = shop.place(world, {
    includesTax: true,
    invoiceWhen: "paid_or_sent",
    sendsUnpaid: false,
    cod: false,
    location: "kendal",
    series: "GB",
    day: "2026-12-20",
    lines,
  });
  assert.ok(order);
  const card = shop.ask(world, order, "online");
  assert.ok(card && shop.settle(world, card, true));
  assert.deepEqual(said(last(world, "invoice")), {
    net: 10_949,
    tax: [
      ["VAT", 200_000, 1_446],
      ["VAT", 0, 0],
    ],
    gross: 12_395,
  });
  const parcel = shop.pack(world, order, whole(world, order));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  returnOne(world, order, "wellies");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 1_800,
    tax: [["VAT", 0, 0]],
    gross: 1_800,
  });
  assert.ok(shop.allowance(world, order, "jacket", 1_000));
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 833,
    tax: [["VAT", 200_000, 167]],
    gross: 1_000,
  });
  assert.equal(last(world, "credit_note").lines[0]?.quantity, 0);
  assert.equal(shop.dueNow(world, order), -2_800);
  checkRules(world, new Map());
});

test("The EU: a German shop sells to France at the French rate, and to a French business without VAT", () => {
  const items = [item("shirt", "Linen shirt", 7_900, 2), item("belt", "Belt", 3_500, 1)];
  const order = { items, promotions: [], charges: [charge("delivery", "DHL", 690)] };
  const toFrance = priceOrder(order, byRates(issuers.leinen, "FR", null), true);
  assert.deepEqual(
    toFrance.lines.map((line) => line.taxes[0]?.amount),
    [2_633, 583, 115],
  );
  assert.deepEqual([toFrance.totals.total, toFrance.totals.tax[0]?.amount], [19_990, 3_331]);
  const atHome = priceOrder(order, byRates(issuers.leinen, "DE", null), true);
  assert.deepEqual(
    [atHome.totals.total, atHome.lines[0]?.taxes[0]?.amount],
    [19_990, 2_523],
    "the same price, with German tax inside",
  );
  const business = priceOrder(
    order,
    {
      by: "rates",
      rates,
      issuer: issuers.leinen,
      to: { country: "FR", region: null },
      on: "2026-12-20",
      reverseCharge: true,
    },
    true,
  );
  assert.deepEqual(
    [
      business.lines.map((line) => line.value),
      business.totals.total,
      business.totals.tax,
      business.totals.taxRemoved,
    ],
    [[13_167, 2_917, 575], 16_659, [], 3_331],
  );
  const inGermany = priceOrder(
    order,
    {
      by: "rates",
      rates,
      issuer: issuers.leinen,
      to: { country: "DE", region: null },
      on: "2026-12-20",
      reverseCharge: true,
    },
    true,
  );
  assert.equal(
    inGermany.totals.total,
    19_990,
    "goods that stay in Germany keep their VAT, whoever buys them",
  );
  const small = priceOrder(order, byRates(issuers.klein, "FR", null), true);
  assert.equal(
    small.lines[0]?.taxes[0]?.amount,
    2_523,
    "below 10,000 euros a year, a Berlin shop charges German VAT in France",
  );

  const world = open({ "shirt@berlin": 9, "belt@berlin": 9 });
  const placed = shop.place(world, {
    includesTax: true,
    invoiceWhen: "paid_or_sent",
    sendsUnpaid: false,
    cod: false,
    location: "berlin",
    series: "DE",
    day: "2026-12-20",
    lines: toFrance.lines,
  });
  assert.ok(placed);
  const card = shop.ask(world, placed, "online");
  assert.ok(card && shop.settle(world, card, true));
  assert.deepEqual(said(last(world, "invoice")), {
    net: 16_659,
    tax: [["VAT", 200_000, 3_331]],
    gross: 19_990,
  });
  const parcel = shop.pack(world, placed, whole(world, placed));
  assert.ok(parcel && shop.step(world, parcel, "sent") && shop.step(world, parcel, "delivered"));
  returnOne(world, placed, "shirt");
  assert.deepEqual(said(last(world, "credit_note")), {
    net: 6_583,
    tax: [["VAT", 200_000, 1_317]],
    gross: 7_900,
  });
  checkRules(world, new Map());
});
