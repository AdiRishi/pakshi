import { searchModes } from "@repo/definition";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const where = {
  /** `null` for every collection that the definition's `search` names. */
  in: Schema.NullOr(Schema.Array(Schema.String)),
  limit: Schema.Int,
  where: Schema.optionalKey(Schema.JsonObject),
  /** To read prices in. Without it, the first one that the site collects. */
  currency: Schema.optionalKey(Schema.String),
};

const Found = Schema.Struct({
  collection: Schema.String,
  /** The one of `entry` and `passage`. */
  language: Schema.String,
  /** As a list of the collection shows it. */
  entry: Schema.Record(Schema.String, Schema.Json),
  passage: Schema.Struct({
    /** `null` if they are in a private field. */
    text: Schema.NullOr(Schema.String),
    field: Schema.String,
    /** The second of a recording at which it is said. */
    at: Schema.NullOr(Schema.Finite),
  }),
});
export type Found = typeof Found.Type;

const who = { visitor: true } as const;

/** What `site.search` asks the Runtime for. Both answer with the best first, each entry once. */
export const search = contract("search", {
  operations: {
    rebuild: operation({
      says: "Rebuilds the search index from published content.",
      input: {},
      output: Schema.Void,
      who: { staff: { can: "settings.edit" } },
    }),
    find: operation({
      says: "Finds entries by their meaning and by their words.",
      input: {
        words: Schema.String,
        mode: Schema.optionalKey(Schema.Literals([...searchModes, "exact"])),
        /** Sites built through format 6 sent exact instead of mode. */
        exact: Schema.optionalKey(Schema.Boolean),
        ...where,
        /** `null` on a site with one language. */
        languages: Schema.NullOr(Schema.NonEmptyArray(Schema.String)),
      },
      output: Schema.Array(Found),
      who,
      reads: true,
    }),
    like: operation({
      says: "Finds entries that are like this one.",
      /** One collection with the ID of an entry. */
      input: {
        entry: Schema.Record(Schema.String, Schema.String),
        mode: Schema.optionalKey(Schema.Literals(searchModes)),
        ...where,
        /** `null` on a site with one language. */
        language: Schema.NullOr(Schema.String),
      },
      output: Schema.Array(Found),
      who,
      reads: true,
    }),
  },
});
