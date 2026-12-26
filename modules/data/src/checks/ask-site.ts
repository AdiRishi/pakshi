import { labelOf, isTranslated } from "@repo/definition";
import { handlerName, ownerOf, type Json, type WireProblem } from "@repo/definition/wire";
import { Call, log, Memory, Refusal, Site, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Somebody waits for it, and the store's own check has as long. */
const patience = "2 seconds";

/** One entry or record that somebody wants to save, as it would be then. */
export interface ToCheck {
  readonly id: string;
  /** The language that goes online, or the one of whoever writes a record. */
  readonly language: string;
  readonly entry: Row;
  /** As it is now. `null` for something new, and for a page that isn't online yet. */
  readonly before: Row | null;
  /** What somebody wrote. The same again gets the answer that it had before. */
  readonly written: Json;
}

const Verdict = Schema.NullOr(
  Schema.Struct({
    refused: Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
  }),
);
type Verdict = typeof Verdict.Type;
const readAnswer = Schema.decodeUnknownEffect(Schema.Array(Verdict));

export interface Refused extends Pick<ToCheck, "id" | "language"> {
  readonly why: string | { readonly [field: string]: string };
}

/** Whether the site has a rule of its own for a collection. */
export const hasCheck = (name: string) =>
  Effect.map(Call, ({ release }) => release.definition.handlers.checks?.includes(name) === true);

/** The site's code broke or was too slow. The same again can work, so a plan is tried again. */
const noAnswer = () => staffRefusal("too_many", forStaff.said("check.noAnswer"));

/**
 * Asks the rule of the site about all of them in one call, and gives those that it refuses. It must
 * not run in a transaction, because the site's code can take its time.
 */
export const askSite = Effect.fn("data.check")(function* (
  { name }: Collection,
  all: readonly ToCheck[],
) {
  // SAFETY: Its keys begin with "check", and nobody else writes those.
  const memory = ((yield* Memory) ?? new Map()) as Map<string, Verdict | "late">;
  const keyOf = ({ id, language, written }: ToCheck) =>
    JSON.stringify(["check", name, id, language, written]);
  const unknown = all.filter((one) => !memory.has(keyOf(one)));
  if (unknown.length) {
    const { extension, name: ownName } = ownerOf(name);
    const entries = unknown.map(({ id, language, entry, before }) => ({
      id,
      language,
      entry,
      before,
    }));
    const verdicts = yield* (yield* Site)
      .run(handlerName("check", ownName, extension), { entries })
      .pipe(
        Effect.flatMap(readAnswer),
        Effect.timeoutOrElse({
          duration: patience,
          orElse: () => {
            // Asking about each of them again would take as long each time.
            for (const one of unknown) memory.set(keyOf(one), "late");
            return Effect.fail(new Error(`The check of ${name} took more than ${patience}.`));
          },
        }),
        Effect.tapError((error) => log.error("The site's own check didn't answer", error)),
        Effect.mapError(() => noAnswer()),
      );
    for (const [at, one] of unknown.entries()) memory.set(keyOf(one), verdicts[at] ?? null);
  }
  const answers = all.map((one) => [one, memory.get(keyOf(one)) ?? null] as const);
  if (answers.some(([, answer]) => answer === "late")) return yield* noAnswer();
  return answers.flatMap(([{ id, language }, answer]): readonly Refused[] =>
    answer === null || answer === "late" ? [] : [{ id, language, why: answer.refused }],
  );
});

/** The refusal of one entry, with the sentences of the site beside its fields. */
export const refusalOf = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  refused: readonly Refused[],
) {
  const { languages } = (yield* Call).release.definition;
  const problems = refused.flatMap(({ language, why }): readonly WireProblem[] =>
    Predicate.isString(why)
      ? []
      : Object.entries(why).map(([field, message]) => {
          const definition = fields.get(field)?.field;
          const isOwn = definition !== undefined && isTranslated(definition);
          return {
            field,
            path: field,
            label: labelOf(field, definition ?? {}),
            message,
            wrong: `${field} is refused by the site: ${message}`,
            ...(isOwn && languages.length > 1 && { language }),
          };
        }),
  );
  const sentences = refused.flatMap(({ why }) => (Predicate.isString(why) ? [why] : []));
  const once = [...new Map(problems.map((one) => [JSON.stringify(one), one])).values()];
  const said = [...new Set(sentences)];
  return new Refusal({
    code: "invalid",
    message: [...said, ...once.map(({ path, message }) => `${name}.${path}: ${message}`)].join(
      "\n",
    ),
    ...(said.length && { says: { lines: said } }),
    collection: name,
    fields: [...new Set(once.map(({ field }) => field))],
    ...(once.length && { problems: once }),
  });
});
