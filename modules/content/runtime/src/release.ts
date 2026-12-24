import type { Database, JsonObject, Statement } from "@pakshi/runtime";
import {
  cannotHold,
  changesMeaning,
  collectionDisappeared,
  definitionsOf,
  disappeared,
  fieldOfKey,
  hasSwitchedFile,
  lostParts,
  prepareSchema,
  refuse,
  refusesStored,
  sameStorage,
  settleSchema,
  switchesFiles,
  valuesOf,
  withoutHidden,
  writtenAs,
} from "@repo/collections";
import { ContentOptions } from "@repo/content-contract";
import { defaultOf, validateValues, type Value } from "@repo/fields";
import {
  and,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  notExists,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  entries,
  isLive,
  layoutFor,
  openStored,
  openTables,
  schedules,
  storedFields,
  translations,
  type Live,
  type LiveTables,
} from "./tables.js";
import { storedForm, storedNames } from "./values.js";

const pageSize = 500;

/** Reads the values that drafts hold for one field, in every language, a page at a time. */
const eachDraftedValue = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  collection: string,
  key: string,
  localized: boolean,
  read: (value: Value) => void,
) {
  const path = `$."${key}"`;
  const owned = db
    .select({ id: entries.id })
    .from(entries)
    .where(eq(entries.collection, collection));
  const [table, column, belongs] = localized
    ? ([translations, translations.data, inArray(translations.entry, owned)] as const)
    : ([entries, entries.shared, eq(entries.collection, collection)] as const);
  for (let last = 0; ;) {
    const rows = yield* run(
      db
        // The arrow keeps JSON as text. Without it SQLite would turn `true` into 1.
        .select({ row: sql<number>`rowid`, value: sql<string>`${column} -> ${path}` })
        .from(table)
        .where(and(sql`rowid > ${last}`, belongs, sql`${column} ->> ${path} IS NOT NULL`))
        .orderBy(sql`rowid`)
        .limit(pageSize),
    );
    for (const { value } of rows) read(JSON.parse(value));
    if (rows.length < pageSize) return;
    last = rows.at(-1)?.row ?? last;
  }
});

/** Counts the live translations with a value in one field. */
const countLive = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { table, columns, links }: Live,
  key: string,
) {
  const column = columns.get(key)?.column;
  const link = links.get(key)?.table;
  const filled = column
    ? isNotNull(column)
    : link &&
      exists(
        db
          .select({ found: sql`1` })
          .from(link)
          .where(eq(link.record, table._revision)),
      );
  if (!filled) return 0;
  const [row] = yield* run(db.select({ total: count() }).from(table).where(filled));
  return row?.total ?? 0;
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

/**
 * Visitors who ask for no language get the default one, and only see the site's own languages.
 * A change of either must not empty the pages they read today.
 */
const checkLanguages = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { locales, defaultLocale }: ContentOptions,
  before: string | undefined,
  shown: readonly ContentOptions[] | undefined,
) {
  const mayGo = (locale: string) =>
    locales.includes(locale) ||
    (shown !== undefined && !shown.some((earlier) => earlier.locales.includes(locale)));

  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  const tables = [...known].flatMap(([collection, rows]) => openStored(collection, rows) ?? []);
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
      if (!mayGo(locale)) lost.set(locale, (lost.get(locale) ?? 0) + total);
    if (before === undefined || before === defaultLocale) continue;
    const next = alias(table, "next");
    const [row] = yield* run(
      db
        .select({ total: count() })
        .from(table)
        .where(
          and(
            eq(table._locale, before),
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
  const waiting = yield* run(
    db
      .select({ locale: schedules.locale, total: count() })
      .from(schedules)
      .where(sql`${schedules.locale} NOT IN ${valuesOf(locales)}`)
      .groupBy(schedules.locale),
  );
  const planned = waiting.find(({ locale }) => !mayGo(locale));
  if (planned)
    return yield* refuse(
      `The site no longer has the language "${planned.locale}". Scheduled publications in it: ${planned.total}. Cancel them first, or keep the language.`,
    );
  if (untranslated)
    return yield* refuse(
      `The default language cannot change from "${before}" to "${defaultLocale}" yet. Published entries without a "${defaultLocale}" version: ${untranslated}. Publish them in "${defaultLocale}" first.`,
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
  {
    hides,
    live,
    shown,
  }: {
    readonly hides: boolean;
    readonly live: JsonObject | undefined;
    readonly shown: readonly JsonObject[];
  },
) {
  const { collections, locales } = options;
  const { db, run } = database;
  const read = (earlier: JsonObject | undefined) =>
    Option.toArray(Schema.decodeUnknownOption(ContentOptions)(earlier));
  const [running] = read(live);
  const liveTables = running && openTables(running.collections);
  const earlier = shown.flatMap(read);
  const shownTables = earlier.map((release) => openTables(release.collections));
  if (!hides || earlier.length)
    yield* checkLanguages(database, options, running?.defaultLocale, hides ? earlier : undefined);
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  for (const [collection, rows] of known) {
    const fields = Object.hasOwn(collections, collection)
      ? collections[collection]?.fields
      : undefined;
    if (!fields) {
      if (hides && !shownTables.some((release) => release.has(collection))) continue;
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
    const stored = openStored(collection, rows);
    const written = new Map(
      [...writtenAs(new Map(), liveTables?.get(collection))].map(([key, field]) => [
        fieldOfKey(key, field),
        field,
      ]),
    );
    for (const [key, known] of Object.entries(stored?.fields ?? {})) {
      const before = written.get(key) ?? known;
      const after = next.get(key);
      const localized = before.localized === true;
      if (after && !sameStorage(before, after.field))
        return yield* refuse(cannotHold(collection, after.name, before, after.field));
      const moved = after && (after.field.localized === true) !== localized;
      const changed =
        after && [before, known].some((definition) => changesMeaning(definition, after.field));
      const guards = hides ? definitionsOf(shownTables, collection, key) : undefined;
      if (after ? !moved && !changed : guards?.length === 0) continue;
      let total = 0;
      let refused = 0;
      let switched = 0;
      const lost = new Map<string, number>();
      yield* eachDraftedValue(database, collection, key, localized, (value) => {
        total += 1;
        if (!after || moved) return;
        if (hasSwitchedFile(value, after.field, known, before)) switched += 1;
        for (const part of lostParts(value, after.field, guards))
          lost.set(part, (lost.get(part) ?? 0) + 1);
        const { value: kept } = withoutHidden(after.field, value);
        if (Object.keys(validateValues({ value: after.field }, { value: kept }, false)).length)
          refused += 1;
      });
      if (!after) {
        if (total) return yield* refuse(disappeared(collection, key, total));
        continue;
      }
      const path = `${collection}.${after.name}`;
      if (moved) {
        const holding = Math.max(total, stored ? yield* countLive(database, stored, key) : 0);
        if (holding)
          return yield* refuse(
            `${path} cannot ${localized ? "stop" : "start"} having translations. Entries with a value: ${holding}. Add a new field with its own key, copy the values to it, then remove this one.`,
          );
      }
      const [part] = lost;
      if (part) return yield* refuse(disappeared(collection, after.name + part[0], part[1]));
      if (switched) return yield* refuse(switchesFiles(path, switched));
      if (refused) return yield* refuse(refusesStored(path, refused));
    }
  }
  return yield* prepareSchema(database, tables, layoutFor(locales), {
    hides,
    live: liveTables,
    shown: shownTables,
  });
});

/** Fills the defaults of required fields into drafts and live entries, and settles the indexes. */
export const settleContent = Effect.fnUntraced(function* (
  database: Database["Service"],
  { collections, locales }: ContentOptions,
  tables: LiveTables,
) {
  const filled = Object.entries(collections).flatMap(([collection, { fields }]) =>
    Object.entries(fields).flatMap(([name, field]) => {
      const [key = name] = storedNames({ [name]: field });
      const preset = field.required ? defaultOf(field) : undefined;
      return preset === undefined
        ? []
        : [fillDrafts(database, collection, key, field.localized === true, preset)];
    }),
  );
  const [first, ...rest] = filled;
  if (first) yield* database.batch([first, ...rest]);
  yield* settleSchema(database, tables, layoutFor(locales));
});
