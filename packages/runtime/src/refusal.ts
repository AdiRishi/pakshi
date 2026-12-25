import * as Schema from "effect/Schema";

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
    // Only staff get these three, before a call runs.
    "signed_out",
    "not_allowed",
    "second_step",
  ]),
  message: Schema.String,
  /** What the developer can change so that it doesn't happen. */
  fix: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
}) {}
