import * as Schema from "effect/Schema";

/** What every list for staff takes. One that can be filtered or sorted adds `where` and `orderBy`. */
export const listing = {
  /** Words to look for. `null` for all. */
  search: Schema.NullOr(Schema.String),
  /** From 1 to 100. Without it, 50. */
  limit: Schema.optionalKey(Schema.Int),
  /** `nextCursor` of the page before. `null` for the first page. */
  cursor: Schema.NullOr(Schema.String),
  /** Also counts them all, which reads each of them. So ask once, and not for every page. */
  total: Schema.optionalKey(Schema.Boolean),
};

/** What a list of things with an amount and a time takes, such as payments and orders. */
export const sortedListing = {
  ...listing,
  /** An amount is compared as a number, whatever its currency. */
  orderBy: Schema.optionalKey(
    Schema.Array(
      Schema.Tuple([Schema.Literals(["at", "amount"]), Schema.Literals(["asc", "desc"])]),
    ),
  ),
  /**
   * By what the list says that it has, such as `at`, and by the amount in a currency, as in
   * `{ amountGBP: { gte: { $money: [1000, "GBP"] } } }`.
   */
  where: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
};
const SortedListing = Schema.Struct(sortedListing);
export type SortedListing = typeof SortedListing.Type;

/** What every list of the site's own code takes. */
export const siteListing = {
  /** From 1 to 100. */
  limit: Schema.Int,
  /** `nextCursor` of the page before. One that nobody knows starts from the top. */
  cursor: Schema.NullOr(Schema.String),
  /** The number of a page, from 1, in place of a cursor. */
  page: Schema.optionalKey(Schema.Int),
  /** Also counts them all. */
  total: Schema.optionalKey(Schema.Boolean),
  /** Somebody goes through all of them. Then a page can be longer, and its cursor has to fit. */
  isAll: Schema.optionalKey(Schema.Boolean),
};
/** What every list answers to the site's own code. */
export const sitePageOf = <Item extends Schema.Top>(item: Item) => ({
  items: Schema.Array(item),
  nextCursor: Schema.NullOr(Schema.String),
  total: Schema.NullOr(Schema.Int),
});

/** What every list answers in Studio. */
export const pageOf = <Item extends Schema.Top>(item: Item) => ({
  items: Schema.Array(item),
  /** `null` after the last page. */
  nextCursor: Schema.NullOr(Schema.String),
  /** How many there are on all pages, if somebody asked for it. */
  total: Schema.NullOr(Schema.Int),
  /** What was counted, for a `Selection` of all of them. Only the Runtime reads it. */
  seen: Schema.NullOr(Schema.String),
});
