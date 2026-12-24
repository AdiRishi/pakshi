import type { Database } from "@pakshi/runtime";
import {
  filterBy,
  invalid,
  orDefault,
  ordering,
  readLinks,
  readPage,
  sorted,
  valuesOf,
} from "@repo/collections";
import type { ContentOptions, Entry, Page, PublishedEntries, Query } from "@repo/content-contract";
import { titleField, type Value } from "@repo/fields";
import { and, desc, eq, exists, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { isLive, revisions, type Live, type LiveTables } from "./tables.js";
import { fromLive, liveValues, requiredDefaults, storedName } from "./values.js";

type Row = Live["table"]["$inferSelect"];

function idsIn(value: Value | undefined): readonly string[] {
  return [value ?? []].flat().filter(Predicate.isString);
}

export function openQueries(
  database: Database["Service"],
  tables: LiveTables,
  { locales, defaultLocale, collections }: ContentOptions,
) {
  const { db, run } = database;

  const find = Effect.fnUntraced(function* (collection: string) {
    return tables.get(collection) ?? (yield* invalid(`Unknown collection "${collection}".`));
  });

  const languages = Effect.fnUntraced(function* (locale = defaultLocale, fallback = false) {
    if (!locales.includes(locale)) return yield* invalid(`This site has no language "${locale}".`);
    return fallback && locale !== defaultLocale ? [locale, defaultLocale] : [locale];
  });

  /**
   * Chooses the one row visitors see for each entry. A withdrawn translation hides the
   * default language, just as a live one does.
   */
  function visible(
    { table: source }: Live,
    table: Pick<Record<keyof Row, SQLiteColumn>, "_entry" | "_locale" | "_withdrawn">,
    [wanted = "", fallback]: readonly string[],
  ) {
    const own = alias(source, "own");
    const untranslated = notExists(
      db
        .select({ found: sql`1` })
        .from(own)
        .where(and(eq(own._entry, table._entry), eq(own._locale, wanted))),
    );
    return and(
      isLive(table),
      fallback === undefined
        ? eq(table._locale, wanted)
        : and(
            // The plus stops SQLite from reading one language after the other and sorting both.
            sql`+${table._locale} IN (${wanted}, ${fallback})`,
            or(eq(table._locale, wanted), untranslated),
          ),
    );
  }

  /** A filter must not find an entry through a reference that visitors cannot see. */
  const referencesVisible = Effect.fnUntraced(function* (
    { fields, collection }: Live,
    where: NonNullable<Query["where"]>,
    shown: readonly string[],
  ) {
    const conditions: SQL[] = [];
    for (const [name, value] of Object.entries(where)) {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      if (field?.type !== "reference") continue;
      if (!Predicate.isString(value))
        return yield* invalid(`Filter ${collection}.${name} by the ID of one entry.`);
      const other = yield* find(field.collection);
      const target = alias(other.table, "target");
      conditions.push(
        exists(
          db
            .select({ found: sql`1` })
            .from(target)
            .where(and(eq(target._entry, value), visible(other, target, shown))),
        ),
      );
    }
    return and(...conditions);
  });

  const toEntries = Effect.fnUntraced(function* (target: Live, rows: readonly Row[]) {
    const { fields = {} } = collections[target.collection] ?? {};
    const linked = yield* readLinks(
      database,
      target,
      rows.map((row) => row._revision),
    );
    return rows.map((row): Entry => ({
      collection: target.collection,
      id: row._entry,
      locale: row._locale,
      revision: row._revision,
      data: {
        ...requiredDefaults(fields),
        ...fromLive(fields, liveValues(target, row, linked.get(row._revision))),
      },
    }));
  });

  /** Replaces each reference with the IDs visitors can see, and with the entries to include. */
  const expand: (
    target: Live,
    items: readonly Entry[],
    shown: readonly string[],
    include?: Query["include"],
  ) => Effect.Effect<Entry[], Error> = Effect.fnUntraced(function* (
    target,
    items,
    shown,
    include = {},
  ) {
    const references = Object.entries(target.fields).flatMap(([name, field]) =>
      field.type === "reference" ? [{ name, field, included: include[name] === true }] : [],
    );
    const known = new Map<string, Entry | null>();
    for (const [collection, uses] of Map.groupBy(references, ({ field }) => field.collection)) {
      const ids = uses.flatMap(({ name }) => items.flatMap(({ data }) => idsIn(data[name])));
      if (!ids.length) continue;
      const other = yield* find(collection);
      const chosen = and(
        sql`${other.table._entry} IN ${valuesOf([...new Set(ids)])}`,
        visible(other, other.table, shown),
      );
      if (uses.some(({ included }) => included)) {
        const rows = yield* run(db.select().from(other.table).where(chosen));
        const found = yield* expand(other, yield* toEntries(other, rows), shown);
        for (const entry of found) known.set(entry.id, entry);
      } else {
        const rows = yield* run(
          db.select({ id: other.table._entry }).from(other.table).where(chosen),
        );
        for (const { id } of rows) known.set(id, null);
      }
    }
    return items.map((item) => {
      const data = { ...item.data };
      for (const { name, field, included } of references) {
        const ids = idsIn(item.data[name]).filter((id) => known.has(id));
        delete data[name];
        data[name + (field.many ? "Ids" : "Id")] = field.many ? ids : (ids[0] ?? null);
        if (!included) continue;
        const targets = ids.flatMap((id) => known.get(id) ?? []);
        data[name] = field.many ? targets : (targets[0] ?? null);
      }
      return { ...item, data };
    });
  });

  const checkIncludes = Effect.fnUntraced(function* (
    { fields, collection }: Live,
    include: Query["include"] = {},
  ) {
    for (const name of Object.keys(include))
      if (!Object.hasOwn(fields, name) || fields[name]?.type !== "reference")
        return yield* invalid(`Cannot include ${collection}.${name}.`);
  });

  const list = Effect.fnUntraced(function* (
    collection: string,
    { locale, fallback, where = {}, orderBy = {}, include, limit = 25, cursor }: Query,
  ): Effect.fn.Return<Page, Error> {
    const target = yield* find(collection);
    yield* checkIncludes(target, include);
    const shown = yield* languages(locale, fallback);
    const { table } = target;
    const source = {
      target,
      system: { id: { column: table._entry, field: { type: "text" } } },
    } as const;
    const matches = yield* filterBy(database, source, where);
    for (const name of Object.keys(orderBy))
      // An ID says nothing to visitors, and it could belong to an entry they cannot see.
      if (Object.hasOwn(target.fields, name) && target.fields[name]?.type === "reference")
        return yield* invalid(`Cannot sort by ${collection}.${name}.`);
    const order = yield* ordering(source, orderBy);
    const query = [collection, shown, sorted(where), Object.entries(orderBy)];
    const reachable = yield* referencesVisible(target, where, shown);
    const { rows, nextCursor } = yield* readPage(
      database,
      { order, query, cursor, limit },
      (part) =>
        db
          .select()
          .from(table)
          .where(and(visible(target, table, shown), matches, reachable, part.where))
          .orderBy(...part.orderBy)
          .limit(part.limit),
      (row) => ({ ...row, id: row._entry }),
    );
    return {
      items: yield* expand(target, yield* toEntries(target, rows), shown, include),
      nextCursor,
    };
  });

  const get = Effect.fnUntraced(function* (
    collection: string,
    id: string,
    { locale, fallback, include }: Pick<Query, "locale" | "fallback" | "include">,
  ) {
    const target = yield* find(collection);
    yield* checkIncludes(target, include);
    const shown = yield* languages(locale, fallback);
    const rows = yield* run(
      db
        .select()
        .from(target.table)
        .where(and(eq(target.table._entry, id), visible(target, target.table, shown))),
    );
    const [entry = null] = yield* expand(target, yield* toEntries(target, rows), shown, include);
    return entry;
  });

  /** Resolves a draft's references the way a visitor would see them. */
  const show = Effect.fnUntraced(function* (entry: Entry, fallback: boolean) {
    const target = yield* find(entry.collection);
    const [shown = entry] = yield* expand(
      target,
      [entry],
      yield* languages(entry.locale, fallback),
    );
    return shown;
  });

  /** Answers other modules, whose records point at published entries. */
  const published: PublishedEntries["Service"] = {
    known: Effect.fnUntraced(function* (collection, ids) {
      const { table } = yield* find(collection);
      const rows = yield* run(
        db
          .selectDistinct({ id: table._entry })
          .from(table)
          .where(and(sql`${table._entry} IN ${valuesOf(ids)}`, isLive(table))),
      );
      return rows.map(({ id }) => id);
    }),
    get: Effect.fnUntraced(function* (collection, ids) {
      const target = yield* find(collection);
      const { table } = target;
      const shown = [defaultLocale];
      const rows = yield* run(
        db
          .select()
          .from(table)
          .where(and(sql`${table._entry} IN ${valuesOf(ids)}`, visible(target, table, shown))),
      );
      return yield* expand(target, yield* toEntries(target, rows), shown);
    }),
    titles: Effect.fnUntraced(function* (collection, choice) {
      const target = yield* find(collection);
      const { table, columns, fields } = target;
      const name = titleField(fields) ?? "";
      const named = columns.get(name);
      const title = named
        ? sql<string>`coalesce(${orDefault(named.column, named.fallback)}, '')`
        : sql<string>`''`;
      if ("search" in choice)
        return yield* run(
          db
            .select({ id: table._entry, title })
            .from(table)
            .where(
              and(
                sql`instr(lower(${title}), lower(${choice.search})) > 0`,
                visible(target, table, [defaultLocale]),
              ),
            )
            .orderBy(title, table._entry)
            .limit(50),
        );
      const last = alias(revisions, "last");
      const key = named ? storedName(name, named.field) : "";
      const before = db
        .select({ title: sql`last.data ->> ${key}` })
        .from(last)
        .where(
          and(
            eq(last.entry, table._entry),
            eq(last.locale, table._locale),
            eq(last.action, "publish"),
          ),
        )
        .orderBy(desc(last.createdAt))
        .limit(1);
      const rows = yield* run(
        db
          .select({
            id: table._entry,
            title:
              sql<string>`CASE ${table._withdrawn} WHEN 0 THEN ${title} ELSE coalesce((${before}), '') END`.as(
                "title",
              ),
            withdrawn: table._withdrawn,
          })
          .from(table)
          .where(
            and(sql`${table._entry} IN ${valuesOf(choice.ids)}`, eq(table._locale, defaultLocale)),
          )
          .orderBy(sql`title`, table._entry)
          .limit(50),
      );
      return rows.map(({ withdrawn, ...found }) => (withdrawn ? { ...found, withdrawn } : found));
    }),
  };

  return { list, get, show, published };
}
export type PublicQueries = ReturnType<typeof openQueries>;
