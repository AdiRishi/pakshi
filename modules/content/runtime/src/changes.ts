import type { Database, Statement } from "@pakshi/runtime";
import { insertIf, insertLinks } from "@repo/collections";
import type { Revision } from "@repo/content-contract";
import { mediaReferences, type Problems, type Value, type Values } from "@repo/fields";
import { and, eq, exists, ne, notExists, sql, type SQL } from "drizzle-orm";

import {
  entries,
  images,
  isLive,
  revisions,
  schedules,
  translations,
  type Live,
} from "./tables.js";

type Query = Database["Service"]["db"];

interface Target {
  readonly stored: Live;
  readonly id: string;
  /** The version this change is based on, or nothing for a new entry. */
  readonly previous: string | undefined;
  readonly shared: Values;
  readonly createKey?: string | undefined;
  readonly actor: string;
  readonly now: number;
}

/**
 * Collects the statements of one change to an entry.
 *
 * D1 does not roll a batch back when an update matches no rows. So the first statement moves
 * the entry to a fresh version only if every condition holds, and each later statement runs
 * only if that version is there.
 */
export function openChange(
  db: Query,
  { stored, id, previous, shared, createKey, actor, now }: Target,
) {
  const { collection, table } = stored;
  const version = crypto.randomUUID();
  const applied = exists(
    db
      .select({ found: sql`1` })
      .from(entries)
      .where(eq(entries.version, version)),
  );
  const conditions: SQL[] = [];
  const writes: Statement[] = [];

  function record(
    locale: string,
    action: Revision["action"],
    data: Values,
    problems: Problems | null = null,
  ) {
    const revision = crypto.randomUUID();
    const row = { id: revision, entry: id, locale, action, actor, data, createdAt: now, problems };
    writes.push(insertIf(db, revisions, row, applied));
    return revision;
  }

  function saveDraft(locale: string, data: Values, action: "save" | "restore") {
    writes.push(
      db
        .delete(translations)
        .where(and(eq(translations.entry, id), eq(translations.locale, locale), applied)),
      insertIf(db, translations, { entry: id, locale, data }, applied),
    );
    record(locale, action, { ...shared, ...data });
  }

  function unschedule(locale: string) {
    writes.push(
      db
        .delete(schedules)
        .where(and(eq(schedules.entry, id), eq(schedules.locale, locale), applied)),
    );
  }

  /** Returns the revision to publish when the time comes. */
  function schedule(locale: string, data: Values, dueAt: number, reviewed: readonly string[]) {
    const revision = record(locale, "schedule", data);
    unschedule(locale);
    writes.push(insertIf(db, schedules, { entry: id, locale, revision, dueAt, reviewed }, applied));
    return revision;
  }

  function cancel(locale: string, data: Values, problems?: Problems) {
    record(locale, "cancel", data, problems);
    unschedule(locale);
  }

  /** Replaces what visitors see in one language. */
  function show(locale: string, data: Values, withdrawn: boolean) {
    const revision = record(locale, withdrawn ? "withdraw" : "publish", data);
    const values = withdrawn ? {} : data;
    writes.push(
      db.delete(table).where(and(eq(table._entry, id), eq(table._locale, locale), applied)),
      insertIf(
        db,
        table,
        {
          ...Object.fromEntries([...stored.columns.keys()].map((name) => [name, values[name]])),
          _revision: revision,
          _entry: id,
          _locale: locale,
          _withdrawn: withdrawn,
        },
        applied,
      ),
    );
    for (const [name, links] of stored.links) {
      const ids = values[name];
      if (Array.isArray(ids) && ids.length)
        writes.push(insertLinks(db, links, revision, ids, applied));
    }
    const shown = new Set(mediaReferences(stored.fields, values).map((file) => file.id));
    writes.push(
      db.delete(images).where(and(eq(images.entry, id), eq(images.locale, locale), applied)),
    );
    if (shown.size)
      writes.push(
        db.insert(images).select(sql`SELECT ${id}, ${locale}, value
          FROM json_each(${JSON.stringify([...shown])}) WHERE ${applied}`),
      );
  }

  /** Finds another live entry with this value. Only the languages of a localized field differ. */
  function taken(name: string, value: Value, locale: string) {
    const unique = stored.columns.get(name);
    if (!unique?.field.unique) return;
    return db
      .select({ found: sql`1` })
      .from(table)
      .where(
        and(
          eq(unique.column, value),
          isLive(table),
          ne(table._entry, id),
          unique.field.localized ? eq(table._locale, locale) : undefined,
        ),
      );
  }

  function publish(locale: string, data: Values) {
    for (const [name, value] of Object.entries(data)) {
      const other = taken(name, value, locale);
      if (other) conditions.push(notExists(other));
    }
    show(locale, data, false);
    unschedule(locale);
  }

  function withdraw(locale: string, data: Values) {
    show(locale, data, true);
    unschedule(locale);
  }

  /** Refuses the whole change unless this holds when it is saved. */
  function requires(condition: SQL) {
    conditions.push(condition);
  }

  /** Another change can delete an entry while this one is on its way to point at it. */
  function pointAt(ids: readonly string[]) {
    if (ids.length)
      conditions.push(sql`NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(ids)}) AS target
        WHERE NOT EXISTS (SELECT 1 FROM ${entries} AS known WHERE known.id = target.value))`);
  }

  function statements(): readonly [Statement, ...Statement[]] {
    const row = { id, collection, shared, version, updatedAt: now };
    return [
      previous === undefined
        ? insertIf(db, entries, { ...row, createKey }, and(...conditions) ?? sql`1`)
            .onConflictDoNothing({ target: [entries.collection, entries.createKey] })
            .returning({ id: entries.id })
        : db
            .update(entries)
            .set({ shared, version, updatedAt: now })
            .where(and(eq(entries.id, id), eq(entries.version, previous), ...conditions))
            .returning({ id: entries.id }),
      ...writes,
    ];
  }

  return {
    statements,
    saveDraft,
    schedule,
    cancel,
    requires,
    pointAt,
    publish,
    show,
    withdraw,
    taken,
  };
}
