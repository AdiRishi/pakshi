import * as Schema from "effect/Schema";

/** What is wrong with one input, for whoever filled it in. */
export const Problem = Schema.Struct({
  /** The field of the collection. */
  field: Schema.String,
  /** The same field, or a place inside its list or blocks, such as "sections.2.title". */
  path: Schema.String,
  /** The language of the draft that has the problem. */
  language: Schema.optionalKey(Schema.String),
  /** Such as "Title is required." */
  message: Schema.String,
});
export type Problem = typeof Problem.Type;

/**
 * Something that a visitor or a colleague can cause, such as a full class. Nothing was saved. It
 * reaches the site as it is, and every other failure becomes a plain sentence there.
 */
export class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>(
  "@repo/runtime/Refusal",
)("Refusal", {
  code: Schema.Literals([
    "invalid",
    "duplicate",
    "condition",
    "out_of_range",
    "full",
    "not_found",
    "in_use",
    "too_many",
    "signed_out",
    // Only staff get these two, before a call runs.
    "not_allowed",
    "second_step",
  ]),
  message: Schema.String,
  /** What the developer can change so that it doesn't happen. */
  fix: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
  /** One for each mistake in what somebody filled in. */
  problems: Schema.optionalKey(Schema.Array(Problem)),
}) {}
