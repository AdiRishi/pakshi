import { SaidSchema } from "@repo/definition/schema";
import { inEnglish, type Reader, type Said, write } from "@repo/definition/texts";
import * as Schema from "effect/Schema";

/** What is wrong with one input, for whoever filled it in. */
export const Problem = Schema.Struct({
  /** The field of the collection. */
  field: Schema.String,
  /** The same field, or a place inside its list or blocks, such as "sections.2.title". */
  path: Schema.String,
  /** The language of the draft that has the problem. */
  language: Schema.optionalKey(Schema.String),
  /** What people call that place, such as "Sections, 2, Title". */
  label: Schema.String,
  /** A sentence to show beside the input, such as "Please fill this in." */
  message: Schema.String,
  /** The same before it is in any language. */
  says: Schema.optionalKey(SaidSchema),
});
export type Problem = typeof Problem.Type;

/**
 * Something that a visitor or a colleague can cause, such as a full class. Nothing was saved. It
 * reaches the site as it is, and every other failure becomes a plain sentence there.
 */
export class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>(
  "@repo/module/Refusal",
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
    "cannot_pay",
    // These three never reach the site's code. The visitor goes to the page for it.
    "signed_out",
    "preview",
    "closed",
    // For staff, and for the site's code while it does what a button of theirs asks.
    "not_allowed",
    "second_step",
  ]),
  /** For whoever wrote the site's code. */
  message: Schema.String,
  /** For people, who read it in their language. They see `message` only if this is missing. */
  says: Schema.optionalKey(SaidSchema),
  /** What the developer can change so that it doesn't happen. */
  fix: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  /** The `name` of the rule in `capacity` that is full. */
  rule: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
  /** One for each mistake in what somebody filled in. */
  problems: Schema.optionalKey(Schema.Array(Problem)),
}) {}

type More = Omit<ConstructorParameters<typeof Refusal>[0], "code" | "message" | "says">;

/** Something that staff can cause, so whoever wrote the site's code needs no other words. */
export const staffRefusal = (code: Refusal["code"], says: Said, more: More = {}) =>
  new Refusal({ ...more, code, message: inEnglish(says), says });

/** What crosses to Studio or stands on a page: the same refusal for one reader. */
export const forReader = (
  { says, message, problems, ...rest }: typeof Refusal.Encoded,
  reader: Reader,
): typeof Refusal.Encoded => ({
  ...rest,
  message: write(says ?? message, reader),
  ...(problems && {
    problems: problems.map(({ says: own, ...problem }) => ({
      ...problem,
      message: write(own ?? problem.message, reader),
    })),
  }),
});
