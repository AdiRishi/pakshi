import { chooseLanguage } from "@repo/data";
import { Database, Refusal, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { writeOptions } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import type { ShopInput } from "../contract/index.ts";
import { checkOpen, selectedMarket } from "../prices/markets.ts";
import { nameOfCode } from "../rules/codes.ts";
import { shopOfSite } from "../site.ts";
import { cartOwner, currentBuyer, guestCart } from "./owner.ts";
import { checkRevision, readCart, selectionOf } from "./read.ts";
import { showCart } from "./show.ts";

const mostLines = 100;
const mostOfOne = 10_000;
const longestNote = 500;
const longestCode = 50;

const show = Effect.fnUntraced(function* (owner: string, language: string) {
  return yield* showCart(yield* readCart(owner, language), language);
});

export const getCart = Effect.fn("shop.cart.get")(function* ({
  language,
}: ShopInput<"shop.cart.get">) {
  yield* shopOfSite;
  // Looking at an empty cart leaves nothing in the browser.
  const { accountId, guest } = yield* currentBuyer;
  return yield* show(accountId ?? guestCart(guest) ?? "", yield* chooseLanguage(language));
});

const checkQuantity = (quantity: number, least: number) =>
  Number.isInteger(quantity) && quantity >= least && quantity <= mostOfOne
    ? Effect.void
    : new Refusal({
        code: "invalid",
        message: `${quantity} can't be a quantity. Use a whole number from ${least} to ${mostOfOne}.`,
        fields: ["quantity"],
      });

/** Remembers when somebody last changed a cart, and makes it if there is none. */
const touch = Effect.fnUntraced(function* (owner: string, revision?: string) {
  if (revision !== undefined) yield* checkRevision(yield* selectionOf(owner), revision);
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  return sql<object>`INSERT INTO shop_carts (owner, updated_at) VALUES (${owner}, ${now})
    ON CONFLICT (owner) DO UPDATE SET updated_at = excluded.updated_at`;
});

export const chooseMarket = Effect.fn("shop.cart.market")(function* ({
  revision,
  market,
  language,
}: ShopInput<"shop.cart.market">) {
  const { sql, batch } = yield* Database;
  const owner = yield* cartOwner;
  yield* shopOfSite;
  yield* checkOpen(market);
  yield* batch([
    yield* touch(owner, revision),
    sql`UPDATE shop_carts SET market = ${market === "default" ? null : market}, code = NULL
        WHERE owner = ${owner} AND coalesce(market, 'default') <> ${market}`,
  ]);
  return yield* show(owner, yield* chooseLanguage(language));
}, transaction);

const readProducts = rowsOf(Schema.Struct({ product: Schema.String }));

export const addToCart = Effect.fn("shop.cart.add")(function* ({
  language: asked,
  variantId,
  quantity,
  note,
}: ShopInput<"shop.cart.add">) {
  const { sql, batch, guard } = yield* Database;
  yield* shopOfSite;
  yield* checkQuantity(quantity, 1);
  const wish = note?.trim() ?? "";
  if (wish.length > longestNote)
    return yield* new Refusal({
      code: "invalid",
      message: `A note can have ${longestNote} characters.`,
      fields: ["note"],
    });
  const language = yield* chooseLanguage(asked);
  const [known] = yield* readProducts(
    sql`SELECT product FROM shop_variants WHERE id = ${variantId}`,
  );
  const market = yield* selectedMarket;
  const offered = known && (yield* offeredBy([known.product], language, market)).get(variantId);
  if (!offered)
    return yield* new Refusal({
      code: "not_found",
      message: "No product has a variant with this ID.",
      fix: "Pass the ID of one of product.variants, and not that of the product.",
      fields: ["variantId"],
    });

  const owner = yield* cartOwner;
  const { product, title, options, price } = offered;
  yield* batch([
    yield* touch(owner),
    sql`INSERT INTO shop_cart_lines ${sql.insert({
      id: crypto.randomUUID(),
      owner,
      product,
      variant: variantId,
      note: wish,
      quantity,
      title,
      options: writeOptions(options),
      price,
      currency: market.currency,
      added_at: yield* Clock.currentTimeMillis,
    })} ON CONFLICT (owner, variant, note) DO UPDATE SET
      quantity = min(quantity + excluded.quantity, ${mostOfOne}), title = excluded.title,
      options = excluded.options, price = excluded.price, currency = excluded.currency`,
    guard(
      "too many lines",
      sql`SELECT 1 WHERE ${mostLines} < (SELECT count(*) FROM shop_cart_lines
        WHERE owner = ${owner})`,
    ),
  ]).pipe(
    Effect.catchTag("RuleBroken", () =>
      Effect.fail(
        new Refusal({ code: "too_many", message: `A cart can have ${mostLines} lines.` }),
      ),
    ),
  );
  return yield* show(owner, language);
});

export const setQuantity = Effect.fn("shop.cart.set")(function* ({
  revision,
  language: asked,
  lineId,
  quantity,
}: ShopInput<"shop.cart.set">) {
  const { sql, batch } = yield* Database;
  yield* shopOfSite;
  yield* checkQuantity(quantity, 0);
  const owner = yield* cartOwner;
  // One that is gone was taken out in another tab, and the answer shows that.
  yield* batch([
    yield* touch(owner, revision),
    quantity === 0
      ? sql`DELETE FROM shop_cart_lines WHERE id = ${lineId} AND owner = ${owner}`
      : sql`UPDATE shop_cart_lines SET quantity = ${quantity}
          WHERE id = ${lineId} AND owner = ${owner}`,
  ]);
  return yield* show(owner, yield* chooseLanguage(asked));
}, transaction);

export const applyCode = Effect.fn("shop.cart.applyCode")(function* ({
  revision,
  language: asked,
  code,
}: ShopInput<"shop.cart.applyCode">) {
  const { sql, batch } = yield* Database;
  yield* shopOfSite;
  const owner = yield* cartOwner;
  const name = nameOfCode(code).slice(0, longestCode) || null;
  yield* batch([
    yield* touch(owner, revision),
    sql`UPDATE shop_carts SET code = ${name} WHERE owner = ${owner}`,
  ]);
  return yield* show(owner, yield* chooseLanguage(asked));
}, transaction);
