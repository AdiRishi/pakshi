import type { Database, Statement } from "@pakshi/runtime";
import { readPage, valuesOf } from "@repo/collections";
import type { Draft, DraftPage, DraftQuery, Revision } from "@repo/content-contract";
import { titleField, type Fields, type Values } from "@repo/fields";
import { and, desc, eq, or, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Storage } from "./storage.js";
import { entries, isLive, revisions, schedules, translations, type Live } from "./tables.js";
import {
  digest,
  fieldsVersion,
  fromStored,
  liveValues,
  requiredDefaults,
  storedNames,
} from "./values.js";

type Query = Database["Service"]["db"];

/** One language of an entry, as it is stored. */
export interface Snapshot {
  readonly entry: typeof entries.$inferSelect;
  readonly translation: Values;
  readonly live: { readonly revision: string; readonly values: Values } | null;
  readonly schedule: typeof schedules.$inferSelect | null;
}

/** The draft's own values, including those of hidden fields. */
export const draftValues = ({ entry, translation }: Snapshot): Values => ({
  ...entry.shared,
  ...translation,
});

/** The draft as the site's fields show it now. */
export const shownValues = (fields: Fields, snapshot: Snapshot): Values => ({
  ...requiredDefaults(fields),
  ...fromStored(fields, draftValues(snapshot)),
});

/**
 * Changes when the draft does, and also when the site's fields do. Staff then review the
 * fields they actually see.
 */
export const versionOf = Effect.fnUntraced(function* (
  { entry }: Pick<Snapshot, "entry">,
  locale: string,
  fields: Fields,
) {
  return yield* digest(JSON.stringify([entry.version, locale, yield* fieldsVersion(fields)]));
});

/** Selects everything about some entries in one language. Each table is read on its own. */
export function selectSnapshots(
  db: Query,
  { table, links }: Live,
  ids: readonly string[],
  locale: string,
): readonly [Statement, ...Statement[]] {
  const wanted = valuesOf(ids);
  const live = and(sql`${table._entry} IN ${wanted}`, eq(table._locale, locale), isLive(table));
  return [
    db
      .select()
      .from(entries)
      .where(sql`${entries.id} IN ${wanted}`),
    db
      .select()
      .from(translations)
      .where(and(sql`${translations.entry} IN ${wanted}`, eq(translations.locale, locale))),
    db
      .select()
      .from(schedules)
      .where(and(sql`${schedules.entry} IN ${wanted}`, eq(schedules.locale, locale))),
    db.select().from(table).where(live),
    ...[...links.values()].map(({ table: link }) =>
      db
        .select()
        .from(link)
        .where(
          sql`${link.record} IN ${db.select({ revision: table._revision }).from(table).where(live)}`,
        )
        .orderBy(link.record, link.position),
    ),
  ];
}

interface Link {
  readonly record: string;
  readonly target: string;
}

/** Reads the answers to `selectSnapshots`, in the same order. */
export function readSnapshots(
  stored: Live,
  [found, translated, scheduled, published, ...linked]: readonly [
    readonly (typeof entries.$inferSelect)[],
    readonly (typeof translations.$inferSelect)[],
    readonly (typeof schedules.$inferSelect)[],
    readonly Live["table"]["$inferSelect"][],
    ...(readonly Link[])[],
  ],
): ReadonlyMap<string, Snapshot> {
  const translation = new Map(translated.map((row) => [row.entry, row.data]));
  const schedule = new Map(scheduled.map((row) => [row.entry, row]));
  const live = new Map(
    published.map((row) => {
      const links = new Map(
        [...stored.links.keys()].map((name, index) => [
          name,
          (linked[index] ?? [])
            .filter((link) => link.record === row._revision)
            .map((link) => link.target),
        ]),
      );
      return [row._entry, { revision: row._revision, values: liveValues(stored, row, links) }];
    }),
  );
  return new Map(
    found
      .filter(({ collection }) => collection === stored.collection)
      .map((entry) => [
        entry.id,
        {
          entry,
          translation: translation.get(entry.id) ?? {},
          live: live.get(entry.id) ?? null,
          schedule: schedule.get(entry.id) ?? null,
        },
      ]),
  );
}

export const loadSnapshots = Effect.fnUntraced(function* (
  { db, batch }: Database["Service"],
  stored: Live,
  ids: readonly string[],
  locale: string,
) {
  const results = yield* batch(selectSnapshots(db, stored, ids, locale));
  // SAFETY: Each answer has the type of the statement at its position above.
  return readSnapshots(stored, results as Parameters<typeof readSnapshots>[1]);
});

export const toDraft = Effect.fnUntraced(function* (
  collection: string,
  fields: Fields,
  locale: string,
  snapshot: Snapshot,
): Effect.fn.Return<Draft> {
  const { entry, live, schedule } = snapshot;
  const { id, updatedAt } = entry;
  return {
    collection,
    id,
    locale,
    updatedAt,
    scheduledAt: schedule?.dueAt ?? null,
    version: yield* versionOf(snapshot, locale, fields),
    data: shownValues(fields, snapshot),
    live: live && {
      collection,
      id,
      locale,
      revision: live.revision,
      data: { ...requiredDefaults(fields), ...fromStored(fields, live.values) },
    },
  };
});

/**
 * Newest change first. A search looks through every value of the draft, however deep, but not
 * at the ID and the type of a block.
 */
export const listDrafts = Effect.fnUntraced(function* (
  database: Database["Service"],
  storage: Storage,
  collection: string,
  fields: Fields,
  { locale, q = "", limit = 25, cursor }: DraftQuery,
): Effect.fn.Return<DraftPage, Error> {
  const { db } = database;
  const stored = yield* storage.find(collection);
  if (!stored) return { items: [], nextCursor: null };
  const search = q.trim();
  const order = [
    { name: "updatedAt", column: entries.updatedAt, direction: "desc" },
    { name: "id", column: entries.id, direction: "desc" },
  ] as const;
  const shown = valuesOf(storedNames(fields));
  const mentions = (values: typeof entries.shared | typeof translations.data) =>
    sql`EXISTS (SELECT 1 FROM json_each(${values}) AS field, json_tree(json_quote(field.value)) AS part
      WHERE field.key IN ${shown} AND instr(lower(part.atom), lower(${search}))
        AND NOT (part.key IN ('id', 'type') AND part.path GLOB '*]'))`;
  const { rows: page, nextCursor } = yield* readPage(
    database,
    { order, query: [collection, locale, search], cursor, limit },
    (part) =>
      db
        .select({ id: entries.id, updatedAt: entries.updatedAt })
        .from(entries)
        .where(
          and(
            eq(entries.collection, collection),
            part.where,
            search
              ? or(
                  eq(entries.id, search),
                  mentions(entries.shared),
                  sql`EXISTS (SELECT 1 FROM ${translations} WHERE ${and(
                    eq(translations.entry, entries.id),
                    eq(translations.locale, locale),
                    mentions(translations.data),
                  )})`,
                )
              : undefined,
          ),
        )
        .orderBy(...part.orderBy)
        .limit(part.limit),
  );
  const snapshots = yield* loadSnapshots(
    database,
    stored,
    page.map(({ id }) => id),
    locale,
  );
  return {
    items: yield* Effect.forEach(
      page.flatMap(({ id }) => snapshots.get(id) ?? []),
      (snapshot) => toDraft(collection, fields, locale, snapshot),
    ),
    nextCursor,
  };
});

/** What staff call these entries. One without a title in this language is left out. */
export const titlesOf = Effect.fnUntraced(function* (
  database: Database["Service"],
  stored: Live,
  fields: Fields,
  ids: readonly string[],
  locale: string,
) {
  const name = titleField(fields);
  const found = name === undefined ? [] : yield* loadSnapshots(database, stored, ids, locale);
  return [...found].flatMap(([id, snapshot]) => {
    const title = shownValues(fields, snapshot)[name ?? ""];
    return Predicate.isString(title) ? [{ id, title }] : [];
  });
});

export const listRevisions = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  collection: string,
  fields: Fields,
  id: string,
  locale: string,
): Effect.fn.Return<readonly Revision[], Error> {
  const rows = yield* run(
    db
      .select()
      .from(revisions)
      .where(
        and(
          eq(revisions.entry, id),
          eq(revisions.locale, locale),
          sql`EXISTS (SELECT 1 FROM ${entries} WHERE ${and(
            eq(entries.id, id),
            eq(entries.collection, collection),
          )})`,
        ),
      )
      .orderBy(desc(revisions.createdAt), sql`rowid DESC`),
  );
  return rows.map(({ id: revision, action, actor, createdAt, data, problems }) => ({
    id: revision,
    locale,
    action,
    actor,
    createdAt,
    data: fromStored(fields, data),
    ...(problems && { problems }),
  }));
});
