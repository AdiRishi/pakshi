import { onlyItems } from "@repo/definition";
import {
  keyOf,
  problemsIn,
  refuseProblems,
  withoutUnfinished,
  type Problem,
  type Stored,
} from "@repo/fields";
import { Call, Refusal } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { withoutHidden } from "../conditions/hidden.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Draft } from "./draft.ts";
import { withoutDeleted } from "./existing.ts";
import { valuesIn } from "./values-in.ts";

/** What a draft says in some languages of the site, finished or not. */
const valuesOf = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  languages: readonly string[],
) {
  const { languages: known } = (yield* Call).release.definition;
  return yield* withoutDeleted(
    collection,
    new Map(languages.map((language) => [language, valuesIn(collection, draft, language, known)])),
  );
});

/** What is missing or wrong in one language. A field that `showIf` hides needs nothing. */
const problemsOf = (collection: Collection, stored: Stored, language: string): readonly Problem[] =>
  problemsIn(fieldsOf(collection.definition), withoutHidden(collection, stored, language));

/** The IDs of the items that a language leaves out of its page. */
type LeavesOut = ReadonlyMap<string, ReadonlySet<string>>;

/** The finished values of each language, or a refusal that lists what is missing. */
export const finished = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  languages: readonly string[],
  leavesOut: LeavesOut = new Map(),
) {
  const { languages: known } = (yield* Call).release.definition;
  const { name } = collection;
  const unknown = languages.find((language) => !known.includes(language));
  if (unknown !== undefined || !languages.length)
    return yield* new Refusal({
      code: "invalid",
      message: `Choose the languages to publish from ${known.join(", ")}.`,
      says: forStaff.said("publish.chooseLanguage"),
      collection: name,
    });
  // In the order of the site, so that a slug for all languages comes from the first.
  const chosen = known.filter((language) => languages.includes(language));
  const values = new Map(
    [...(yield* valuesOf(collection, draft, chosen))].map(([language, stored]) => [
      language,
      withoutItems(collection, stored, leavesOut.get(language)),
    ]),
  );
  const problems = [...values].flatMap(([language, stored]) =>
    problemsOf(collection, stored, language).map((problem) =>
      known.length > 1 && problem.isOwn ? { ...problem, language } : problem,
    ),
  );
  // What all languages share is missing in each of them, and somebody fills it in once.
  yield* refuseProblems(name, Arr.dedupe(problems));
  return values;
});

function withoutItems(
  { definition }: Collection,
  stored: Stored,
  ids: ReadonlySet<string> = new Set(),
): Stored {
  if (!ids.size) return stored;
  const kept = Object.entries(fieldsOf(definition)).flatMap(([name, field]) => {
    const key = keyOf(name, field);
    const value = stored[key];
    return value === undefined
      ? []
      : [[key, onlyItems(field, value, (id) => !ids.has(id), keyOf)] as const];
  });
  return { ...stored, ...Object.fromEntries(kept) };
}

/**
 * What a preview shows: the draft without the items and blocks that aren't finished. A language
 * isn't there if one of its own fields isn't finished, because the site's code can't show that.
 */
export const showable = Effect.fnUntraced(function* (collection: Collection, draft: Draft) {
  const { languages } = (yield* Call).release.definition;
  const values = yield* valuesOf(collection, draft, languages);
  const cleaned = [...values].map(
    ([language, stored]) =>
      [language, withoutUnfinished(fieldsOf(collection.definition), stored)] as const,
  );
  return new Map(
    cleaned.filter(([language, stored]) => !problemsOf(collection, stored, language).length),
  );
});
