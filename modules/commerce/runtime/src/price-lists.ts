import type { Database } from "@pakshi/runtime";
import type { CatalogueQuery, CatalogueVariant } from "@repo/commerce-contract";
import { portion } from "@repo/quotes";
import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { priceLists } from "./tables.js";

const amounts = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.Int]))),
);

/** The IDs of the products that a price list names. */
export const productsIn = sql`(SELECT json_group_array(p.product_id) FROM commerce_list_products p
  WHERE p.list_id=commerce_price_lists.id)`.mapWith(
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String))),
);

/** The price lists that apply at this moment, with what each one says about one region. */
export const runningLists = (
  { db }: Database["Service"],
  { market, currency }: CatalogueQuery,
  now: number,
) =>
  db
    .select({
      label: sql<string>`${priceLists.title}`.as("list_title"),
      percentOff: priceLists.percentOff,
      everything: priceLists.everything,
      audience: priceLists.audience,
      endsAt: priceLists.endsAt,
      products: productsIn.as("list_products"),
      amounts: sql`(SELECT json_group_array(json_array(p.variant_id,p.amount))
        FROM commerce_list_prices p WHERE p.list_id=commerce_price_lists.id
        AND p.market=${market} AND p.currency=${currency})`
        .mapWith(amounts)
        .as("list_amounts"),
    })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.active, true),
        or(isNull(priceLists.startsAt), lte(priceLists.startsAt, now)),
        or(isNull(priceLists.endsAt), gt(priceLists.endsAt, now)),
      ),
    )
    .orderBy(asc(priceLists.createdAt), asc(priceLists.id));
type RunningList = Awaited<ReturnType<typeof runningLists>>[number];

/** Which of these groups the visitor belongs to. */
export type Belongs = (groups: readonly string[]) => Effect.Effect<ReadonlySet<string>, Error>;

interface Priced {
  readonly productId: string;
  readonly variantId: string;
  readonly unitPrice: number;
}

/** Gives each offer the lowest price that this visitor is entitled to. */
export const applyLists = Effect.fnUntraced(function* <Offer extends Priced>(
  offers: readonly Offer[],
  lists: readonly RunningList[],
  belongs: Belongs,
) {
  const groups = new Set(lists.flatMap(({ audience }) => audience ?? []));
  const own = groups.size ? yield* belongs([...groups]) : groups;
  const rules = lists
    .filter(({ audience }) => audience === null || own.has(audience))
    .map(({ amounts, ...list }) => ({ ...list, amounts: new Map(amounts) }));
  return offers.map((offer) => {
    const from = offer.unitPrice;
    let unitPrice = from;
    let reduced: CatalogueVariant["reduced"] = null;
    for (const { label, endsAt, percentOff, everything, products, amounts } of rules) {
      const share = everything || products.includes(offer.productId) ? percentOff : null;
      const amount =
        amounts.get(offer.variantId) ??
        (share === null ? from : Math.max(1, from - portion(from, share * 100)));
      if (amount < unitPrice) {
        unitPrice = amount;
        reduced = { from, label, endsAt };
      }
    }
    return { ...offer, unitPrice, reduced };
  });
});
