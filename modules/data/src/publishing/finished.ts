import { fieldsIn, onlyItems } from "@repo/definition";
import {
  keyOf,
  problemsIn,
  refuseProblems,
  withoutUnfinished,
  shapeProblems,
  type Stored,
} from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { withoutHidden } from "../conditions/hidden.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import type { Part } from "../writing/parts.ts";
import { plannedValues, publishedValues } from "./approval.ts";
import { chosenLanguages, type Draft, type Plan } from "./draft.ts";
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

/** Hidden fields stay in the draft. Only valid answers may reappear without another publication. */
function checkLanguage(collection: Collection, language: string, stored: Stored, before?: Stored) {
  const fields = fieldsIn(fieldsOf(collection.definition), language);
  const visible = withoutHidden(collection, stored, language);
  const problems = problemsIn(fields, visible, before);
  if (!problems.length) problems.push(...shapeProblems(fields, visible));
  if (visible === stored) return { stored, problems };
  const omitted = [...collection.fields.values()].flatMap(({ name, key }) => {
    const field = fields[name];
    if (!field || visible[key] !== null || stored[key] == null) return [];
    const one = { [name]: field };
    return problemsIn(one, stored).length || shapeProblems(one, stored).length ? [[key, null]] : [];
  });
  return { stored: { ...stored, ...Object.fromEntries(omitted) }, problems };
}

type Source =
  | { readonly id: string }
  | { readonly plan: Plan; readonly draft: Draft }
  | { readonly leavesOut: ReadonlyMap<string, ReadonlySet<string>> };

/** Check new assignments first. Only a correction that needs an exception depends on a prior row. */
export const finished = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  languages: readonly string[],
  source: Source,
) {
  const { name } = collection;
  const { known, chosen } = yield* chosenLanguages(collection, languages);
  const values = new Map<string, Stored>();
  const guards: Part[] = [];
  const problems = [];
  let before: ReadonlyMap<string, Stored> | undefined;
  for (const [language, stored] of yield* valuesOf(collection, draft, chosen)) {
    const kept =
      "leavesOut" in source
        ? withoutItems(collection, stored, source.leavesOut.get(language))
        : stored;
    let checked = checkLanguage(collection, language, kept, before?.get(language));
    if (checked.problems.length && !before && !("leavesOut" in source)) {
      if ("plan" in source) before = plannedValues(collection, source);
      else {
        const published = yield* publishedValues(collection, source.id);
        before = published.values;
        guards.push(published.guard);
      }
      checked = checkLanguage(collection, language, kept, before.get(language));
    }
    values.set(language, checked.stored);
    for (const problem of checked.problems)
      problems.push(known.length > 1 && problem.isOwn ? { ...problem, language } : problem);
  }
  // What all languages share is missing in each of them, and somebody fills it in once.
  yield* refuseProblems(name, Arr.dedupe(problems));
  return { values, guards };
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
export const showable = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  id: string,
) {
  const { values: before } = yield* publishedValues(collection, id);
  const { languages } = (yield* Call).release.definition;
  const shown = new Map<string, Stored>();
  for (const [language, stored] of yield* valuesOf(collection, draft, languages)) {
    const prior = before.get(language);
    const cleaned = withoutUnfinished(
      fieldsIn(fieldsOf(collection.definition), language),
      stored,
      prior,
    );
    const checked = checkLanguage(collection, language, cleaned, prior);
    if (!checked.problems.length) shown.set(language, checked.stored);
  }
  return shown;
});
