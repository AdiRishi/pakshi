import { drafts } from "@repo/data/contract";
import { productsCollection } from "@repo/definition";
import { wireMoney } from "@repo/definition/wire";
import { ask, Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { StaffInput } from "../contract/staff.ts";
import { pricesNow } from "../prices/now.ts";
import { shopOfSite } from "../site.ts";

/** A draft may have no sizes yet, and sizes without a price. */
const readDraft = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: Schema.String,
    variants: Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.String }))),
  }),
);

/**
 * What some products cost, for the list of staff: what buyers pay now, and for one that isn't in the
 * shop what staff have written.
 */
export const showPrices = Effect.fnUntraced(function* ({
  products,
}: StaffInput<"shop.price_list">) {
  const { currency } = yield* shopOfSite;
  const [language] = (yield* Call).release.definition.languages;
  const inShop = [...(yield* offeredBy(products, language)).values()].map(
    ({ product, price }) => [product, price] as const,
  );
  const there = new Set(inShop.map(([product]) => product));
  const others = products.filter((product) => !there.has(product));
  const { items } = yield* ask(drafts, "list", {
    collection: productsCollection,
    language,
    where: { id: { in: others } },
    orderBy: [],
    withPrivate: false,
    limit: Math.max(1, others.length),
    cursor: null,
  });
  const written = yield* Effect.forEach(items, (row) => Effect.orDie(readDraft(row)));
  const { prices } = yield* pricesNow(
    written.flatMap(({ variants }) => (variants ?? []).map(({ id }) => id)),
  );
  const inDrafts = written.flatMap(({ id, variants }) =>
    (variants ?? []).flatMap((variant) => {
      const now = prices.get(variant.id);
      return now ? [[id, now.price] as const] : [];
    }),
  );
  const all = Map.groupBy([...inShop, ...inDrafts], ([product]) => product);
  return [...all].map(([product, prices]) => {
    const amounts = prices.map(([, price]) => price);
    return {
      product,
      from: wireMoney(Math.min(...amounts), currency),
      to: wireMoney(Math.max(...amounts), currency),
    };
  });
});
