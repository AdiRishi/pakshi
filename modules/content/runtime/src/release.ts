import type { Database, Statement } from "@pakshi/runtime";
import {
  changesMeaning,
  collectionDisappeared,
  disappeared,
  prepareSchema,
  presetFor,
  refuse,
  refusesStored,
  sameStorage,
  withoutHidden,
} from "@repo/collections";
import type { ContentOptions } from "@repo/content-contract";
import { validateValues, type Value } from "@repo/fields";
import { and, count, eq, inArray, notExists, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";

import {
  entries,
  isLive,
  layout,
  openStored,
  settings,
  storedFields,
  translations,
  type LiveTables,
} from "./tables.js";
import { storedForm, storedNames } from "./values.js";

/** Reads the values that drafts hold for one field, in every language. */
const draftedValues = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  collection: string,
  key: string,
  localized: boolean,
) {
  const path = `$."${key}"`;
  const stored = localized ? translations.data : entries.shared;
  // The arrow keeps JSON as text. Without it SQLite would turn `true` into 1.
  const value = sql<string>`${stored} -> ${path}`;
  const rows = localized
    ? yield* run(
        db
          .select({ value })
          .from(translations)
          .innerJoin(entries, eq(entries.id, translations.entry))
          .where(sql`${entries.collection} = ${collection} AND ${stored} ->> ${path} IS NOT NULL`),
      )
    : yield* run(
        db
          .select({ value })
          .from(entries)
          .where(sql`${entries.collection} = ${collection} AND ${stored} ->> ${path} IS NOT NULL`),
      );
  return rows.map((row): Value => JSON.parse(row.value));
});

/** A later change of the default must not reach drafts that were written before it. */
function fillDrafts(
  { db }: Database["Service"],
  collection: string,
  key: string,
  localized: boolean,
  preset: Value,
): Statement {
  const path = `$."${key}"`;
  const values = (column: SQLWrapper) =>
    sql`json_set(${column}, ${path}, json(${JSON.stringify(preset)}))`;
  const missing = (column: SQLWrapper) => sql`${column} ->> ${path} IS NULL`;
  if (!localized)
    return db
      .update(entries)
      .set({ shared: values(entries.shared) })
      .where(and(eq(entries.collection, collection), missing(entries.shared)));
  const owned = db
    .select({ id: entries.id })
    .from(entries)
    .where(eq(entries.collection, collection));
  return db
    .update(translations)
    .set({ data: values(translations.data) })
    .where(and(inArray(translations.entry, owned), missing(translations.data)));
}

const defaultSetting = "default_locale";

/**
 * Visitors who ask for no language get the default one, and only see the site's own languages.
 * A change of either must not empty the pages they read today.
 */
const checkLanguages = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { locales, defaultLocale }: ContentOptions,
) {
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  const tables = [...known].flatMap(([collection, rows]) => openStored(collection, rows) ?? []);
  const [before] = yield* run(db.select().from(settings).where(eq(settings.name, defaultSetting)));
  const lost = new Map<string, number>();
  let untranslated = 0;
  for (const { table } of tables) {
    const live = yield* run(
      db
        .select({ locale: table._locale, total: count() })
        .from(table)
        .where(isLive(table))
        .groupBy(table._locale),
    );
    for (const { locale, total } of live)
      if (!locales.includes(locale)) lost.set(locale, (lost.get(locale) ?? 0) + total);
    if (!before || before.value === defaultLocale) continue;
    const next = alias(table, "next");
    const [row] = yield* run(
      db
        .select({ total: count() })
        .from(table)
        .where(
          and(
            eq(table._locale, before.value),
            isLive(table),
            notExists(
              db
                .select({ found: sql`1` })
                .from(next)
                .where(
                  and(eq(next._entry, table._entry), eq(next._locale, defaultLocale), isLive(next)),
                ),
            ),
          ),
        ),
    );
    untranslated += row?.total ?? 0;
  }
  const [gone] = lost;
  if (gone)
    return yield* refuse(
      `The site no longer has the language "${gone[0]}". Published translations in it: ${gone[1]}. Withdraw them first, or keep the language.`,
    );
  if (before && untranslated)
    return yield* refuse(
      `The default language cannot change from "${before.value}" to "${defaultLocale}" yet. Published entries without a "${defaultLocale}" version: ${untranslated}. Publish them in "${defaultLocale}" first.`,
    );
});

/**
 * Checks what drafts hold, which is JSON and not covered by the tables. The rest of the
 * release is then checked against what is live, as for any other collection.
 */
export const prepareContent = Effect.fnUntraced(function* (
  database: Database["Service"],
  options: ContentOptions,
  tables: LiveTables,
  hides: boolean,
) {
  const { collections, defaultLocale } = options;
  const { db, run, batch } = database;
  if (!hides) yield* checkLanguages(database, options);
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  for (const [collection, rows] of known) {
    const fields = Object.hasOwn(collections, collection)
      ? collections[collection]?.fields
      : undefined;
    if (!fields) {
      if (hides) continue;
      const [row] = yield* run(
        db.select({ total: count() }).from(entries).where(eq(entries.collection, collection)),
      );
      if (row?.total) return yield* refuse(collectionDisappeared(collection, row.total));
      continue;
    }
    const next = new Map(
      Object.entries(fields).flatMap(([name, field]) =>
        storedNames({ [name]: field }).map(
          (key) => [key, { name, field: storedForm(field) }] as const,
        ),
      ),
    );
    for (const [key, before] of Object.entries(openStored(collection, rows)?.fields ?? {})) {
      const after = next.get(key);
      const localized = before.localized === true;
      const path = `${collection}.${after?.name ?? key}`;
      const moved = after && (after.field.localized === true) !== localized;
      // A rollback can have hidden parts that neither definition mentions.
      const mayHide = !hides && (before.type === "group" || before.type === "blocks");
      if (after ? !moved && !mayHide && !changesMeaning(before, after.field) : hides) continue;
      if (after && !sameStorage(before, after.field)) continue;
      const values = yield* draftedValues(database, collection, key, localized);
      if (!values.length) continue;
      if (!after) return yield* refuse(disappeared(collection, key, values.length));
      if (moved)
        return yield* refuse(
          `${path} cannot ${localized ? "stop" : "start"} having translations. Drafts with a value: ${values.length}. Add a new field with its own key, copy the values to it, then remove this one.`,
        );
      const read = values.map((value) => withoutHidden(after.field, value));
      const [lost] = hides ? [] : read.flatMap(({ hidden }) => [...hidden]);
      if (lost !== undefined)
        return yield* refuse(
          disappeared(
            collection,
            after.name + lost,
            read.filter(({ hidden }) => hidden.has(lost)).length,
          ),
        );
      const refused = read.filter(
        ({ value }) => Object.keys(validateValues({ value: after.field }, { value }, false)).length,
      );
      if (refused.length) return yield* refuse(refusesStored(path, refused.length));
    }
  }
  const change = yield* prepareSchema(database, tables, layout, hides);
  const filled = Object.entries(collections).flatMap(([collection, { fields }]) => {
    const before = new Map(known.get(collection)?.map((row) => [row.key, row.definition]));
    return Object.entries(fields).flatMap(([name, field]) => {
      const [key = name] = storedNames({ [name]: field });
      const preset = field.required ? presetFor(before.get(key), field) : undefined;
      return preset === undefined
        ? []
        : [fillDrafts(database, collection, key, field.localized === true, preset)];
    });
  });
  const chosen = { name: defaultSetting, value: defaultLocale };
  const remember = batch([
    db.insert(settings).values(chosen).onConflictDoUpdate({ target: settings.name, set: chosen }),
    ...filled,
  ]);
  return Effect.asVoid(Effect.andThen(change, remember));
});
