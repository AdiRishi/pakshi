import { SaidSchema } from "@repo/definition/schema";
import { inEnglish, type Reader, type Said, write } from "@repo/definition/texts";
import { refusalCodes, type WireProblem, type WireRefusal } from "@repo/definition/wire";
import * as Schema from "effect/Schema";

export const Problem: Schema.Codec<WireProblem> = Schema.Struct({
  field: Schema.String,
  path: Schema.String,
  language: Schema.optionalKey(Schema.String),
  label: Schema.String,
  message: Schema.String,
  says: Schema.optionalKey(SaidSchema),
  wrong: Schema.optionalKey(Schema.String),
});
export type Problem = WireProblem;

/**
 * Something that a visitor or a colleague can cause, such as a full class. Nothing of this request was
 * saved. An earlier one for the same decision may have been, and `earlier` says so if that is known. It
 * reaches the site as it is, and every other failure becomes a plain sentence there.
 */
export class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>(
  "@repo/module/Refusal",
)("Refusal", {
  code: Schema.Literals(refusalCodes),
  message: Schema.String,
  says: Schema.optionalKey(SaidSchema),
  fix: Schema.optionalKey(Schema.String),
  collection: Schema.optionalKey(Schema.String),
  rule: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Schema.String)),
  earlier: Schema.optionalKey(Schema.Literals(["saved", "none"])),
  problems: Schema.optionalKey(Schema.Array(Problem)),
}) {}

type More = Omit<ConstructorParameters<typeof Refusal>[0], "code" | "message" | "says">;

/** Something that staff can cause, so whoever wrote the site's code needs no other words. */
export const staffRefusal = (code: Refusal["code"], says: Said, more: More = {}) =>
  new Refusal({ ...more, code, message: inEnglish(says), says });

/** What crosses to Studio or stands on a page: the same refusal for one reader. */
export const forReader = (
  { says, message, problems, ...rest }: WireRefusal,
  reader: Reader,
): WireRefusal => ({
  ...rest,
  message: write(says ?? message, reader),
  ...(problems && {
    problems: problems.map((problem) => {
      const { says: own, wrong: _, ...shown } = problem;
      return { ...shown, message: write(own ?? problem.message, reader) };
    }),
  }),
});
