import { hasOwnWords, isTranslated, type Fields, type SiteDefinition } from "@repo/definition";
import {
  asRead,
  changeWithin,
  itemsIn,
  keyOf,
  type Stored,
  type StoredValue,
  textOf,
} from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { withoutHidden } from "../conditions/hidden.ts";
import { storedIn } from "../reading/rows.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { changedSince, type Draft, type Plan } from "./draft.ts";
import { publishedRows } from "./online.ts";
import { valuesIn } from "./values-in.ts";

/** An item can be online in just one translation while the others wait for its words. */
function withShared(
  fields: Fields,
  live: ReadonlyMap<string, Stored>,
  languages: readonly string[],
): ReadonlyMap<string, Stored> {
  const result = new Map<string, Record<string, StoredValue>>(
    languages.map((language) => [language, { ...live.get(language) }]),
  );
  for (const [name, field] of Object.entries(fields)) {
    if (isTranslated(field)) continue;
    const key = keyOf(name, field);
    if (!hasOwnWords(field)) {
      const shared = live.values().find((row) => row[key] != null)?.[key] ?? null;
      for (const row of result.values()) row[key] ??= shared;
      continue;
    }
    const items = [...live].flatMap(([language, row]) =>
      itemsIn(field, row[key] ?? null).map((item) => ({ language, ...item })),
    );
    const groups = Arr.groupBy(items, ({ id, type }) => JSON.stringify([id, type]));
    const approved = Object.values(groups).map((copies) => {
      const { id, type, fields } = copies[0];
      const rows = new Map(copies.map(({ language, values }) => [language, values]));
      const inside = withShared(fields, rows, languages);
      return { id, type, inside };
    });
    for (const [language, row] of result) {
      row[key] = approved.map(({ id, type, inside }) => ({
        ...(field.kind !== "group" && { id }),
        ...(type !== undefined && { type }),
        ...inside.get(language),
      }));
    }
  }
  return result;
}

const liveValues = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const rows = yield* publishedRows(collection, [id]);
  return new Map(rows.map((row) => [textOf(row.language), storedIn(collection, row)]));
});

export const publishedValues = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { languages } = (yield* Call).release.definition;
  const live = yield* liveValues(collection, id);
  const active = new Map<string, Stored>();
  for (const language of languages) {
    const row = live.get(language);
    if (row) active.set(language, row);
  }
  const values =
    languages.length === 1 || !active.size
      ? active
      : withShared(fieldsOf(collection.definition), active, languages);
  return { values, guard: stillPublished(collection, id, live) };
});

/** Clearing a reference can change the public row without changing the draft revision. */
const stillPublished = (
  collection: Collection,
  id: string,
  before: ReadonlyMap<string, Stored>,
) => ({
  look: Effect.gen(function* () {
    const now = yield* liveValues(collection, id);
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
