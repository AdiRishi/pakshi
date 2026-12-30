import { divideWords, isTranslated, type Fields, type SiteDefinition } from "@repo/definition";
import { asRead, changeWithin, keyOf, type Stored, textOf } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { withoutHidden } from "../conditions/hidden.ts";
import { storedIn } from "../reading/rows.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { changedSince, type Draft, type Plan } from "./draft.ts";
import { publishedRows } from "./online.ts";
import { valuesIn } from "./values-in.ts";

/** Only shared fields travel to a language with no published row of its own. */
export const publishedValues = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { languages } = (yield* Call).release.definition;
  const rows = yield* publishedRows(collection, [id]);
  const values = new Map(rows.map((row) => [textOf(row.language), storedIn(collection, row)]));
  const source = languages.find((language) => values.has(language));
  const first = source && values.get(source);
  if (first && languages.some((language) => !values.has(language))) {
    const shared = Object.fromEntries(
      [...collection.fields.values()].flatMap(({ key, field }) =>
        isTranslated(field)
          ? []
          : [[key, divideWords(field, first[key] ?? null, keyOf).shared] as const],
      ),
    );
    for (const language of languages) if (!values.has(language)) values.set(language, shared);
  }
  return values;
});

/** Clearing a reference can change the public row without changing the draft revision. */
export const stillPublished = (
  collection: Collection,
  id: string,
  before: ReadonlyMap<string, Stored>,
) => ({
  look: Effect.gen(function* () {
    const now = yield* publishedValues(collection, id);
    if (!Equal.equals(now, before)) return yield* changedSince(collection.name);
  }),
});

/** Paths describe the fields checked in the immutable body. The body keeps the item IDs and values. */
function selectFields(
  fields: Fields,
  keep: (path: string, topLevelKey?: string) => boolean,
  parent: readonly string[] = [],
): Fields {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const key = keyOf(name, field);
      const path = [...parent, isTranslated(field) ? "own" : "shared", key];
      if (!keep(JSON.stringify(path), parent.length ? undefined : key)) return [];
      return [
        [
          name,
          changeWithin(field, (children, type) =>
            selectFields(children, keep, [...path, type ?? ""]),
          ),
        ] as const,
      ];
    }),
  );
}

export function checkedFields(
  collection: Collection,
  values: ReadonlyMap<string, Stored>,
  order: SiteDefinition["languages"],
) {
  const keys = Object.fromEntries(
    [...values].map(([language, stored]) => {
      const visible = withoutHidden(collection, stored, language);
      const paths: string[] = [];
      selectFields(fieldsOf(collection.definition), (path, key) => {
        if (key !== undefined && visible[key] == null) return false;
        paths.push(path);
        return true;
      });
      return [language, paths];
    }),
  );
  return { order, keys };
}

export function plannedValues(
  collection: Collection,
  { plan, draft }: { plan: Plan; draft: Draft },
) {
  const { checked } = plan;
  if (!checked) return new Map<string, Stored>();
  return new Map(
    plan.languages.map((language) => {
      const keys = new Set(checked.keys[language]);
      const fields = selectFields(fieldsOf(collection.definition), (path) => keys.has(path));
      const written = valuesIn(collection, draft, language, checked.order, "written");
      return [language, asRead(fields, written)];
    }),
  );
}
