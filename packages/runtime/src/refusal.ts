import * as Schema from "effect/Schema";

import type { TextLanguage, Words } from "./words.ts";

const InWords = Schema.Struct({ en: Schema.String, fr: Schema.String });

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
  /** The same in every language, until somebody has chosen one. */
  words: Schema.optionalKey(InWords),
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
    "cannot_pay",
    // These two never reach the site's code. The visitor goes to the page for it.
    "signed_out",
    "preview",
    // Only staff get these two, before a call runs.
    "not_allowed",
    "second_step",
  ]),
  /** For whoever wrote the site's code. */
  message: Schema.String,
  /** For staff, who see `message` only if this is missing. */
  words: Schema.optionalKey(InWords),
  /** What the developer can change so that it doesn't happen. */
  fix: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  /** The `name` of the rule in `capacity` that is full. */
  rule: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
  /** One for each mistake in what somebody filled in. */
  problems: Schema.optionalKey(Schema.Array(Problem)),
}) {}

type More = Omit<ConstructorParameters<typeof Refusal>[0], "code" | "message" | "words">;

/** Something that only staff can cause, so nobody else reads the words. */
export const staffRefusal = (code: Refusal["code"], words: Words, more: More = {}) =>
  new Refusal({ ...more, code, message: words.en, words });

/** What crosses to Studio: the same refusal in one language. */
export const inLanguage = (
  { words, message, problems, ...rest }: typeof Refusal.Encoded,
  language: TextLanguage,
): typeof Refusal.Encoded => ({
  ...rest,
  message: words?.[language] ?? message,
  ...(problems && {
    problems: problems.map(({ words: own, ...problem }) => ({
      ...problem,
      message: own?.[language] ?? problem.message,
    })),
  }),
});
