import * as Schema from "effect/Schema";

const Fact = Schema.Tuple([Schema.String, Schema.String]);

/**
 * Every word and every number that the page of a document says, in the language of its buyer. It is
 * written once, when the document is issued. So its page always says the same, whatever changes in the
 * texts or in the rules later, and only the layout can become another one.
 */
export const Written = Schema.Struct({
  language: Schema.String,
  direction: Schema.Literals(["ltr", "rtl"]),
  paper: Schema.Literals(["A4", "letter"]),
  title: Schema.String,
  /** The title in the words of the law, if those are others. */
  asInLaw: Schema.NullOr(Schema.String),
  number: Schema.String,
  seller: Schema.Struct({ name: Schema.String, lines: Schema.Array(Schema.String) }),
  /** Such as "Date" with "26 December 2026". */
  facts: Schema.Array(Fact),
  buyer: Schema.NullOr(
    Schema.Struct({
      label: Schema.String,
      name: Schema.String,
      lines: Schema.Array(Schema.String),
    }),
  ),
  /** The first one is for what was sold. */
  columns: Schema.Array(Schema.String),
  rows: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      details: Schema.Array(Schema.String),
      /** One for each other column. `null` where a line has nothing to say. */
      cells: Schema.Array(
        Schema.NullOr(Schema.Struct({ value: Schema.String, more: Schema.Array(Schema.String) })),
      ),
    }),
  ),
  totals: Schema.Array(Fact),
  gross: Fact,
  /** Why some of it has no tax. */
  reasons: Schema.Array(Schema.String),
  footer: Schema.String,
  /** For what an authority gives later. */
  registered: Schema.Struct({ label: Schema.String, code: Schema.String }),
});
export type Written = typeof Written.Type;
