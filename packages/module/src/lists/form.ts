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

/** What every list answers. */
export const pageOf = <Item extends Schema.Top>(item: Item) => ({
  items: Schema.Array(item),
  /** `null` after the last page. */
  nextCursor: Schema.NullOr(Schema.String),
  /** How many there are on all pages, if somebody asked for it. */
  total: Schema.NullOr(Schema.Int),
  /** When they were counted, for a `Selection` of all of them. */
  readAt: Schema.NullOr(Schema.Int),
});
