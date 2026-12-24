import type { Database } from "@pakshi/runtime";
import { fieldOfKey, invalid } from "@repo/collections";
import type { ContentOptions, Decision, Deletion, SiteDeletion } from "@repo/content-contract";
import { titleField } from "@repo/fields";
import { and, eq, exists, inArray, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { loadStored } from "./drafts.js";
import type { Editor } from "./editor.js";
import {
  entries,
  images,
  isLive,
  openStored,
  previews,
  revisions,
  schedules,
  storedFields,
  translations,
} from "./tables.js";

/** How many of the entries that stand in the way are named. */
const mostNamed = 10;

/** Removes an entry for good, but only once nothing on the site needs it. */
export function openDeletion(
  { db, run, batch }: Database["Service"],
  editor: Editor,
  { collections, defaultLocale }: ContentOptions,
) {
  const database = { db, run, batch };

  /**
   * Finds the other entries that point at this one from a draft, a scheduled revision or a live
   * page. It also reads fields that the live release hides, because a later one can show them.
   */
  const referring = Effect.fnUntraced(function* (collection: string, id: string) {
    const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
    const paths: { collection: string; path: string }[] = [];
    const live: SQL[] = [];
    for (const [owner, rows] of known) {
      const pointers = rows.filter(
        ({ definition }) => definition.type === "reference" && definition.collection === collection,
      );
      const names = pointers.map(({ key, definition }) => fieldOfKey(key, definition));
      paths.push(...names.map((name) => ({ collection: owner, path: `$."${name}"` })));
      const stored = names.length ? openStored(owner, rows) : undefined;
      if (!stored) continue;
      const { table, columns, links } = stored;
      const showing = (condition: SQL) =>
        sql`${entries.id} IN ${db.select({ id: table._entry }).from(table).where(condition)}`;
      for (const name of names) {
        const column = columns.get(name)?.column;
        const link = links.get(name)?.table;
        if (column) live.push(showing(eq(column, id)));
        if (link) {
          const pages = db.select({ record: link.record }).from(link).where(eq(link.target, id));
          live.push(showing(inArray(table._revision, pages)));
        }
      }
    }
    const mentions = (document: SQLiteColumn) => sql`EXISTS (
      SELECT 1 FROM json_each(${JSON.stringify(paths)}) AS pointer,
        json_each(${document}, pointer.value ->> 'path') AS target
      WHERE pointer.value ->> 'collection' = ${entries.collection} AND target.value = ${id})`;
    return and(
      ne(entries.id, id),
      or(
        mentions(entries.shared),
        exists(
          db
            .select({ found: sql`1` })
            .from(translations)
            .where(and(eq(translations.entry, entries.id), mentions(translations.data))),
        ),
        exists(
          db
            .select({ found: sql`1` })
            .from(schedules)
            .innerJoin(revisions, eq(revisions.id, schedules.revision))
            .where(and(eq(schedules.entry, entries.id), mentions(revisions.data))),
        ),
        ...live,
      ),
    );
  });

  /** Titles in the default language, for the people who have to change these entries. */
  const describe = Effect.fnUntraced(function* (
    found: readonly { id: string; collection: string }[],
  ) {
    return yield* Effect.forEach(found, ({ id, collection }) =>
      Effect.gen(function* () {
        const definition = Object.hasOwn(collections, collection)
          ? collections[collection]
          : undefined;
        const name = definition && titleField(definition.fields);
        const draft =
          name === undefined ? null : yield* editor.draft(collection, id, defaultLocale);
        const title = name === undefined ? undefined : draft?.data[name];
        return { collection, id, title: Predicate.isString(title) ? title : "" };
      }),
    );
  });

  /** `check` can refuse first. Whatever it read cannot change unseen, as every change is a new version. */
  const remove = Effect.fnUntraced(function* <Refused>(
    collection: string,
    { id, locale, version }: Decision,
    check: Effect.Effect<Refused | undefined, Error>,
  ): Effect.fn.Return<Deletion | Refused, Error> {
    // Read before the draft, so a save in between is noticed when the entry is deleted.
    const [current] = yield* run(
      db.select({ version: entries.version }).from(entries).where(eq(entries.id, id)),
    );
    const draft = yield* editor.draft(collection, id, locale);
    if (!current || !draft) return { status: "missing" };
    if (draft.version !== version) return { status: "conflict" };
    const stored = yield* loadStored(database, collection);
    if (!stored) return yield* invalid(`Unknown collection "${collection}".`);
    const { table } = stored;

    const shown = db
      .select({ locale: table._locale })
      .from(table)
      .where(and(eq(table._entry, id), isLive(table)));
    const live = yield* run(shown);
    if (live.length) return { status: "live", locales: live.map((row) => row.locale) };
    const refused = yield* check;
    if (refused) return refused;
    const users = db
      .select({ id: entries.id, collection: entries.collection })
      .from(entries)
      .where(yield* referring(collection, id));
    const found = yield* run(users.limit(mostNamed));
    if (found.length) return { status: "referenced", by: yield* describe(found) };

    // Everything after the first statement runs only if that one still found nothing in the way.
    const mark = crypto.randomUUID();
    const applied = exists(
      db
        .select({ found: sql`1` })
        .from(entries)
        .where(eq(entries.version, mark)),
    );
    const [marked] = yield* batch([
      db
        .update(entries)
        .set({ version: mark })
        .where(
          and(
            eq(entries.id, id),
            eq(entries.version, current.version),
            notExists(shown),
            sql`NOT EXISTS (SELECT 1 FROM (${users}))`,
          ),
        )
        .returning({ id: entries.id }),
      db.delete(table).where(and(eq(table._entry, id), applied)),
      db.delete(schedules).where(and(eq(schedules.entry, id), applied)),
      db.delete(previews).where(and(eq(previews.entry, id), applied)),
      db.delete(images).where(and(eq(images.entry, id), applied)),
      db.delete(translations).where(and(eq(translations.entry, id), applied)),
      db.delete(revisions).where(and(eq(revisions.entry, id), applied)),
      db.delete(entries).where(eq(entries.version, mark)),
    ]);
    return { status: marked.length ? "deleted" : "conflict" };
  });

  return {
    /** For staff, who may also drop what they scheduled. */
    always: (collection: string, entry: Decision) => remove(collection, entry, Effect.undefined),
    /** For site code, which cannot undo a publication that staff approved. */
    unlessScheduled(collection: string, entry: Decision): Effect.Effect<SiteDeletion, Error> {
      const waiting = run(
        db
          .select({ locale: schedules.locale })
          .from(schedules)
          .where(eq(schedules.entry, entry.id)),
      );
      const check = Effect.map(waiting, (rows) =>
        rows.length
          ? ({ status: "scheduled", locales: rows.map((row) => row.locale) } as const)
          : undefined,
      );
      return remove(collection, entry, check);
    },
  };
}
