import assert from "node:assert/strict";

import { test } from "vitest";

import {
  deliveriesFor,
  fitsPostcode,
  type DeliveryOption,
  type ToDeliver,
} from "../../src/rules/delivery.ts";
import { rate, shares } from "../../src/rules/money.ts";
import { priceFor, type PriceList, type PriceRow } from "../../src/rules/prices.ts";
import { takenOff, whyNot, type Promotion } from "../../src/rules/promotions.ts";

const friday = Date.UTC(2026, 11, 18);
const monday = Date.UTC(2026, 11, 21, 23, 59);

test("a sale with dates beats the usual price, and a wholesale customer keeps their own", () => {
  const lists: PriceList[] = [
    { id: "winter-sale", kind: "sale", startsAt: friday, endsAt: monday, groups: [] },
    { id: "wholesale", kind: "own", startsAt: null, endsAt: null, groups: ["wholesale"] },
  ];
  const rows: PriceRow[] = [
    { listId: null, minQuantity: 1, amount: 149_900 },
    { listId: null, minQuantity: 10, amount: 139_900 },
    { listId: "winter-sale", minQuantity: 1, amount: 119_900 },
    { listId: "wholesale", minQuantity: 1, amount: 104_900 },
  ];
  const during = friday + 3_600_000;
  assert.deepEqual(priceFor(rows, lists, { groups: [], quantity: 1, now: during }), {
    amount: 119_900,
    was: 149_900,
    listId: "winter-sale",
  });
  assert.deepEqual(priceFor(rows, lists, { groups: ["wholesale"], quantity: 1, now: during }), {
    amount: 104_900,
    was: null,
    listId: "wholesale",
  });
  assert.deepEqual(priceFor(rows, lists, { groups: [], quantity: 1, now: monday }), {
    amount: 149_900,
    was: null,
    listId: null,
  });
  assert.deepEqual(priceFor(rows, lists, { groups: [], quantity: 12, now: monday }), {
    amount: 139_900,
    was: null,
    listId: null,
  });
  assert.equal(priceFor([], lists, { groups: [], quantity: 1, now: monday }), null);
});

const promotion = (gives: Promotion["gives"], more: Partial<Promotion> = {}): Promotion => ({
  id: "p",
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
  ...more,
});

const thing = (quantity: number, value: number, tags: readonly string[] = []) => ({
  quantity,
  value,
  tags,
  categories: [],
  onSale: false,
  giftCard: false,
});

test("buy two, get the third at half price takes half off the cheapest of each three", () => {
  const third = promotion({ buy: 2, get: 1, percentOff: rate(50) });
  assert.deepEqual(
    takenOff([thing(2, 8_000), thing(1, 3_000)], [third])[0]?.amounts,
    [1_091, 409],
    "1,500 is saved, and all three pieces share it",
  );
  const free = promotion({ buy: 2, get: 1, percentOff: rate(100) });
  assert.deepEqual(
    takenOff([thing(1, 8_000), thing(1, 8_000), thing(1, 8_000)], [free])[0]?.amounts,
    [2_667, 2_666, 2_667],
    "no jacket is a line of zero that stays when the others come back",
  );
  assert.deepEqual(
    takenOff([thing(7, 7_000)], [third])[0]?.amounts,
    [1_000],
    "seven pieces hold two whole threes",
  );
  assert.deepEqual(takenOff([thing(2, 8_000)], [third]), [], "two pieces are no three");
});

test("a second promotion works on what the first one left, and a gift card is never discounted", () => {
  const taken = takenOff(
    [thing(1, 10_000, ["sale"]), thing(1, 5_000), { ...thing(1, 2_500), giftCard: true }],
    [
      promotion({ percent: rate(20) }, { id: "sale", on: { tags: ["sale"] } }),
      promotion({ amount: 20_000 }, { id: "big" }),
    ],
  );
  assert.deepEqual(taken, [
    { promotionId: "sale", amounts: [2_000, 0, 0] },
    { promotionId: "big", amounts: [8_000, 5_000, 0] },
  ]);
  const alone = promotion({ percent: rate(15) }, { id: "news", withOthers: false });
  const sale = promotion({ percent: rate(20) }, { id: "sale", on: { tags: ["sale"] } });
  assert.deepEqual(
    takenOff([thing(1, 10_000, ["sale"]), thing(1, 5_000)], [sale, alone]),
    [{ promotionId: "news", amounts: [1_500, 750] }],
    "one that stands alone wins if it takes off more",
  );
  assert.deepEqual(
    takenOff([thing(1, 10_000, ["sale"])], [sale, alone]).map((one) => one.promotionId),
    ["sale"],
  );
  const notOnSale = promotion({ percent: rate(10) }, { withSale: false });
  assert.deepEqual(
    takenOff([{ ...thing(1, 10_000), onSale: true }, thing(1, 5_000)], [notOnSale])[0]?.amounts,
    [0, 500],
  );
  const from = promotion({ amount: 1_000 }, { fromSubtotal: 10_000 });
  assert.deepEqual(
    takenOff([thing(1, 500), { ...thing(1, 10_000), giftCard: true }], [from]),
    [],
    "a gift card doesn't bring a cart to an amount",
  );
  assert.equal(
    whyNot(promotion({ percent: 1 }, { uses: 3 }), {
      now: 0,
      groups: [],
      used: 3,
      usedByCustomer: 0,
    }),
    "used_up",
  );
  assert.equal(
    whyNot(promotion({ percent: 1 }, { groups: ["club"] }), {
      now: 0,
      groups: [],
      used: 0,
      usedByCustomer: 0,
    }),
    "not_for_you",
  );
});

test("shares always add up to the whole", () => {
  assert.deepEqual(shares(100, [1, 1, 1]), [33, 34, 33]);
  assert.deepEqual(shares(1, [5, 5]), [1, 0]);
  assert.deepEqual(shares(700, [0, 0]), [700, 0]);
});

test("fuel goes by road, and not to Hawaii", () => {
  const options: DeliveryOption[] = [
    {
      id: "ground",
      title: "Ground",
      zone: { countries: ["US"], regions: { except: ["HI", "AK"] }, postcodes: {} },
      price: {
        byWeight: [
          { upToGrams: 2_000, price: 795 },
          { upToGrams: 20_000, price: 1_495 },
        ],
      },
      freeFrom: 12_000,
      notFor: [],
    },
    {
      id: "air",
      title: "Express by air",
      zone: { countries: ["US"], regions: {}, postcodes: {} },
      price: { flat: 2_400 },
      freeFrom: null,
      notFor: ["cannot-fly"],
    },
  ];
  const stove: ToDeliver["things"][number] = { id: "stove", grams: 900, quantity: 1, tags: [] };
  const fuel = { id: "fuel", grams: 450, quantity: 2, tags: ["cannot-fly"] };
  const cart = (region: string, things: ToDeliver["things"], subtotal = 9_000) =>
    deliveriesFor(options, { to: { country: "US", region, postcode: "97201" }, things, subtotal });
  assert.deepEqual(cart("OR", [stove, fuel]), {
    offered: [{ id: "ground", title: "Ground", price: 795 }],
    blockedBy: [],
  });
  assert.deepEqual(
    cart("OR", [stove], 12_000).offered.map((one) => one.price),
    [0, 2_400],
  );
  assert.deepEqual(cart("HI", [stove, fuel]), { offered: [], blockedBy: ["fuel"] });
  assert.deepEqual(
    cart("HI", [stove]).offered.map((one) => one.id),
    ["air"],
  );
  assert.deepEqual(
    cart("OR", [{ ...stove, quantity: 30 }, fuel]).offered,
    [],
    "27 kg is more than the last line of the price list",
  );
  assert.ok(
    fitsPostcode("00-950", "00-950") &&
      fitsPostcode("96701..96898", "96813-1234") &&
      !fitsPostcode("B*", "BT1 5GS") &&
      fitsPostcode("B*", "B1 1AA"),
  );
  assert.ok(
    fitsPostcode("302*", "302 017") &&
      fitsPostcode("400001..400104", "400050") &&
      !fitsPostcode("400001..400104", "400105"),
  );
});
