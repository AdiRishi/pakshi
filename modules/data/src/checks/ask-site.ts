import { type FieldDefinition, isTranslated, labelOf } from "@repo/definition";
import { handlerName, ownerOf, type WireProblem } from "@repo/definition/wire";
import { Call, log, Refusal, Site, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Somebody waits for it, and the store's own check has as long. */
const patience = "2 seconds";

/** What somebody wants to save, as it would be then, in one language. */
export interface ToCheck {
  /** The language that goes online, or the one of whoever writes a record. */
  readonly language: string;
  readonly entry: Row;
  /** As it is now. `null` for something new, and for a page that isn't online yet. */
  readonly before: Row | null;
}

const Verdict = Schema.NullOr(
  Schema.Struct({
    refused: Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
  }),
);
const readAnswer = Schema.decodeUnknownEffect(Schema.Array(Verdict));

export interface Refused {
  readonly language: string;
  readonly why: string | { readonly [path: string]: string };
}

/** Whether the site has a rule of its own for a collection. */
export const hasCheck = (name: string) =>
  Effect.map(Call, ({ release }) => release.definition.handlers.checks?.includes(name) === true);

const silent = forStaff.said("check.noAnswer");
/** Whether the site's rule broke or was too slow. The same again can work. */
export const hadNoAnswer = ({ says }: Refusal) =>
  Predicate.isObject(says) && "key" in says && "key" in silent && says.key === silent.key;

/**
 * Asks the rule of the site about one entry, in each language that changes for somebody. It must not
 * run in a transaction, because the site's code can take its time.
 */
export const askSite = Effect.fn("data.check")(function* (
  { name }: Collection,
  entries: readonly ToCheck[],
) {
  if (!entries.length) return [];
  const { extension, name: ownName } = ownerOf(name);
  const verdicts = yield* (yield* Site)
    .run(handlerName("check", ownName, extension), {
      entries: entries.map(({ language, entry, before }) => ({ language, entry, before })),
    })
    .pipe(
      Effect.flatMap(readAnswer),
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () => Effect.fail(new Error(`The check of ${name} took more than ${patience}.`)),
      }),
      Effect.tapError((error) => log.error("The site's own check didn't answer", error)),
      Effect.mapError(() => staffRefusal("too_many", silent)),
    );
  return entries.flatMap(({ language }, at): readonly Refused[] => {
    const verdict = verdicts[at];
    return verdict ? [{ language, why: verdict.refused }] : [];
  });
});

/** What a path such as "days.2.time" is called, as in "Days, 2, Time". */
function labelAt(definition: FieldDefinition | undefined, [name = "", ...rest]: readonly string[]) {
  const labels = [labelOf(name, definition ?? {})];
  let fields = definition && "fields" in definition ? definition.fields : {};
  for (const part of rest) {
    const one = fields[part];
    labels.push(/^\d+$/u.test(part) ? part : labelOf(part, one ?? {}));
    if (one) fields = "fields" in one ? one.fields : {};
  }
  return labels.join(", ");
}

/** The refusal of one entry, with the sentences of the site beside its fields. */
export const refusalOf = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  refused: readonly Refused[],
) {
  const { languages } = (yield* Call).release.definition;
  const problems = refused.flatMap(({ language, why }): readonly WireProblem[] =>
    Predicate.isString(why)
      ? []
      : Object.entries(why).map(([path, message]) => {
          const parts = path.split(".");
          const [field = path] = parts;
          const definition = fields.get(field)?.field;
          const isOwn = definition !== undefined && isTranslated(definition);
          return {
            field,
            path,
            label: labelAt(definition, parts),
            message,
            wrong: `${path} is refused by the site: ${message}`,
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
