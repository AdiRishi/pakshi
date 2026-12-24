import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import {
  accepted,
  cart,
  contact,
  create,
  owner,
  product,
  ready,
  saved,
  setup,
  uk,
} from "../store.ts";

const december = (day: number) => Date.UTC(2026, 11, day);
const day = (number: number) => new Date(december(number)).toISOString();
const sale = {
  title: "Christmas sale ",
  percentOff: 20,
  everything: true,
  startsAt: day(10),
  endsAt: day(26),
};
const folded = JSON.stringify([uk.market, uk.currency, "folded"]);

/** What the page shows and what the basket would cost, for one map at a normal price of £5. */
const priced = Effect.gen(function* () {
  const shop = yield* setup();
  const seen = Effect.gen(function* () {
    const offer = (yield* shop.site.catalogue(uk))?.products[0]?.variants[0];
    const quote = yield* ready(shop.site.prepare(owner));
    return { offer, line: quote.lines[0], quote };
  });
  return { ...shop, seen };
});

it.effect("the page and the basket agree on a sale, which starts and ends by itself", () =>
  Effect.gen(function* () {
    const shop = yield* priced;
    yield* saved(shop.site.saveCart({ ...cart, contact }));
    yield* TestClock.setTime(december(9));
    expect(yield* shop.add("price-lists", "christmas", sale)).toEqual({ status: "saved" });
    expect(yield* shop.seen).toMatchObject({
      offer: { unitPrice: 500, reduced: null },
      line: { unitPrice: 500, total: 500 },
    });

    yield* TestClock.setTime(december(10));
    const { offer, line, quote } = yield* shop.seen;
    expect(offer).toMatchObject({
      unitPrice: 400,
      reduced: { from: 500, label: "Christmas sale", endsAt: december(26) },
    });
    expect(line).toMatchObject({
      unitPrice: 400,
      reduced: { from: 500, label: "Christmas sale" },
      total: 400,
    });
    expect(quote.amount).toBe(400);

    yield* TestClock.setTime(december(26));
    const after = yield* shop.seen;
    expect(after.offer).toMatchObject({ unitPrice: 500, reduced: null });
    expect(after.line).not.toHaveProperty("reduced");
  }),
);

it.effect("a quote keeps the sale price when the sale ends before the buyer accepts", () =>
  Effect.gen(function* () {
    const shop = yield* priced;
    yield* saved(shop.site.saveCart({ ...cart, contact }));
    yield* shop.add("price-lists", "christmas", sale);
    yield* TestClock.setTime(december(26) - 60_000);
    const { quote } = yield* shop.seen;
    yield* TestClock.adjust("2 minutes");
    const claim = { buyer: owner.buyer, quoteId: quote.id };
    expect(yield* shop.accept(claim)).toMatchObject({ status: "accepted" });
    expect(yield* accepted(shop, claim)).toMatchObject({ amount: 400 });
  }),
);

it.effect("the lowest of several prices wins, and no list raises one", () =>
  Effect.gen(function* () {
    const shop = yield* priced;
    yield* saved(shop.site.saveCart({ ...cart, contact }));
    const add = Effect.fnUntraced(function* (title: string, amount: number) {
      yield* shop.add("price-lists", title, { title });
      const [list] = (yield* shop.rows("price-lists")).items;
      yield* TestClock.adjust("1 second");
      const values = { list: list?.id ?? "", price: folded, amount };
      expect(yield* shop.add("list-prices", title, values)).toEqual({ status: "saved" });
      expect(yield* shop.add("list-prices", title + " again", values)).toMatchObject({
        status: "duplicate",
      });
    });
    yield* add("Dearer", 9);
    expect((yield* shop.seen).offer).toMatchObject({ unitPrice: 500, reduced: null });
    yield* add("Clearance", 3.5);
    yield* shop.add("price-lists", "ten", { title: "Ten off", percentOff: 10, everything: true });
    const { offer, line } = yield* shop.seen;
    expect(offer).toMatchObject({ unitPrice: 350, reduced: { label: "Clearance" } });
    expect(line).toMatchObject({ unitPrice: 350, total: 350 });
  }),
);

it.effect("staff limit a list to some products, change it and delete it", () =>
  Effect.gen(function* () {
    const shop = yield* priced;
    yield* saved(shop.site.saveCart({ ...cart, contact }));
    const other = { ...product, ...create("guide"), id: "guide", title: "Trail guide" };
    yield* saved(shop.staff.saveProduct(other));
    const half = { title: "Half price", percentOff: 50 };
    expect(yield* shop.add("price-lists", "nothing", half)).toMatchObject({ status: "invalid" });
    yield* shop.add("price-lists", "guides", { ...half, products: ["guide"] });
    expect((yield* shop.seen).offer).toMatchObject({ unitPrice: 500 });

    const read = Effect.gen(function* () {
      const [list] = (yield* shop.rows("price-lists")).items;
      if (!list) throw new Error("No price list");
      return { id: list.id, version: list.version };
    });
    const first = yield* read;
    const changes = { products: ["guide", "map"] };
    expect(yield* shop.change("price-lists.update", { ...first, changes })).toEqual({
      status: "saved",
    });
    expect((yield* shop.seen).offer).toMatchObject({ unitPrice: 250 });
    expect(yield* shop.change("price-lists.update", { ...first, changes: {} })).toEqual({
      status: "conflict",
    });
    expect(yield* shop.change("price-lists.delete", yield* read)).toEqual({ status: "deleted" });
    expect((yield* shop.seen).offer).toMatchObject({ unitPrice: 500, reduced: null });
  }),
);
