import * as Schema from "effect/Schema";

/**
 * Where Studio goes from here. Each module names its own pages in `place`, such as "orders", and
 * Studio leads there. One that Studio doesn't know leads nowhere.
 */
export const Place = Schema.Struct({
  place: Schema.String,
  /** Which one, if the place is about one thing. */
  id: Schema.optionalKey(Schema.String),
  /** For the places "collection" and "entry". */
  collection: Schema.optionalKey(Schema.String),
  /** The part of a list, as in `records.list` and `content.list`. */
  show: Schema.optionalKey(Schema.String),
  /** Only those that somebody has to do something about, as the site says in `waiting`. */
  isWaiting: Schema.optionalKey(Schema.Boolean),
});
export type Place = typeof Place.Type;
