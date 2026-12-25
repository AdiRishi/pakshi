import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

const where = {
  /** `null` for every collection that the definition's `search` names. */
  in: Schema.NullOr(Schema.Array(Schema.String)),
  limit: Schema.Int,
  /** `null` on a site with one language. */
  language: Schema.NullOr(Schema.String),
};

const Found = Schema.Struct({
  collection: Schema.String,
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

/** What `site.search` asks the Runtime for. Both answer with the best first. */
export const SearchCalls = calls(
  call("search.find", {
    input: { words: Schema.String, ...where },
    output: Schema.Array(Found),
  }),
  call("search.like", {
    /** One collection with the ID of an entry. */
    input: { entry: Schema.Record(Schema.String, Schema.String), ...where },
    output: Schema.Array(Found),
  }),
);
