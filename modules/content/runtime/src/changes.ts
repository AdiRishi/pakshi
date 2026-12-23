import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import {
  mediaReferences,
  type Collection,
  type Revision,
  type Value,
  type Values,
} from "@repo/content-contract";

import { column, decodeValues, scalarFields, table } from "./schema.js";

export function valuesFor(collection: Collection, data: Values, localized: boolean): Values {
  return Object.fromEntries(
    Object.entries(collection.fields).flatMap(([key, field]) => {
      const value = Object.hasOwn(data, key) ? data[key] : undefined;
      return Boolean(field.localized) === localized && value !== undefined ? [[key, value]] : [];
    }),
  );
}

function references(collection: Collection, data: Values) {
  return Object.entries(collection.fields).flatMap(([key, field]) => {
    const value = Object.hasOwn(data, key) ? data[key] : undefined;
    if (field.type !== "reference" || value == null) return [];
    const ids: readonly Value[] = Array.isArray(value) ? value : [value];
    return ids.map((id, position) => ({
      field: key,
      collection: field.collection,
      target: id,
      position,
      many: field.many,
    }));
  });
}

export async function missingReferences(db: D1Database, collection: Collection, data: Values) {
  const refs = references(collection, data);
  const errors = new Map<string, string>();
  if (refs.length) {
    const rows = await db
      .prepare(`SELECT DISTINCT json_extract(r.value,'$.field') AS field
      FROM json_each(?) r LEFT JOIN content_entries e
      ON e.id=json_extract(r.value,'$.target') AND e.collection=json_extract(r.value,'$.collection')
      WHERE e.id IS NULL`)
      .bind(JSON.stringify(refs))
      .all<{ field: string }>();
    for (const row of rows.results) errors.set(row.field, "reference");
  }
  const assets = mediaReferences(collection.fields, data);
  if (assets.size) {
    const missing = await db
      .prepare(`SELECT ref.key AS field FROM json_each(?) ref WHERE NOT EXISTS (
        SELECT 1 FROM media_assets m WHERE m.id=ref.value AND m.status='ready'
      )`)
      .bind(JSON.stringify(Object.fromEntries(assets)))
      .all<{ field: string }>();
    for (const row of missing.results) errors.set(row.field, "media");
  }
  return Object.fromEntries(errors);
}

interface Mutation {
  mediaEnabled: boolean;
  db: D1Database;
  collection: Collection;
  name: string;
  id: string;
  previous: string | null;
  actor: string;
  shared: string;
}

// D1 does not roll a batch back when an UPDATE matches zero rows. Only a
// successful compare-and-set installs the fresh version that gates all writes.
export function changes({
  db,
  mediaEnabled,
  collection,
  name,
  id,
  previous,
  actor,
  shared,
}: Mutation) {
  const version = crypto.randomUUID();
  const now = Date.now();
  const guard = "EXISTS (SELECT 1 FROM content_entries WHERE version=?)";
  const statements: D1PreparedStatement[] = [
    previous === null
      ? db
          .prepare(
            "INSERT INTO content_entries (id,collection,shared,version,updated_at) VALUES (?,?,?,?,?)",
          )
          .bind(id, name, shared, version, now)
      : db
          .prepare(
            "UPDATE content_entries SET version=?,shared=?,updated_at=? WHERE id=? AND version=?",
          )
          .bind(version, shared, now, id, previous),
  ];

  function record(locale: string, action: Revision["action"], data: Values) {
    const revision = crypto.randomUUID();
    statements.push(
      db
        .prepare(`INSERT INTO content_revisions (revision,id,locale,action,actor,data,created_at)
      SELECT ?,?,?,?,?,?,? WHERE ${guard}`)
        .bind(revision, id, locale, action, actor, JSON.stringify(data), now, version),
    );
    return revision;
  }

  function edit(locale: string, data: Values, action: "save" | "restore") {
    const translated = valuesFor(collection, data, true);
    statements.push(
      db
        .prepare(`INSERT INTO content_translations (id,locale,data)
      SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(id,locale) DO UPDATE SET data=excluded.data`)
        .bind(id, locale, JSON.stringify(translated), version),
    );
    record(locale, action, data);
  }

  function schedule(locale: string, data: Values, due: number) {
    const revision = record(locale, "schedule", data);
    statements.push(
      db
        .prepare(`INSERT INTO content_schedule (id,locale,revision,due)
      SELECT ?,?,?,? WHERE ${guard}
      ON CONFLICT(id,locale) DO UPDATE SET revision=excluded.revision,due=excluded.due`)
        .bind(id, locale, revision, due, version),
    );
  }

  function unschedule(locale: string) {
    statements.push(
      db
        .prepare(`DELETE FROM content_schedule WHERE id=? AND locale=? AND ${guard}`)
        .bind(id, locale, version),
    );
  }

  function cancel(locale: string, data: Values) {
    record(locale, "cancel", data);
    unschedule(locale);
  }

  function project(locale: string, data: Values, action: "publish" | "withdraw") {
    const revision = record(locale, action, data);
    const source = table(name);
    const withdrawn = action === "withdraw";
    const fields = scalarFields(collection);
    const names = [
      "id",
      "locale",
      "revision",
      "data",
      "withdrawn",
      ...fields.map(([key]) => column(key)),
    ];
    const values = [
      id,
      locale,
      revision,
      JSON.stringify(withdrawn ? {} : data),
      Number(withdrawn),
      ...fields.map(([key, field]) => {
        const value = Object.hasOwn(data, key) ? data[key] : undefined;
        if (withdrawn || value == null) return null;
        return field.type === "boolean" ? Number(value) : value;
      }),
    ];
    statements.push(
      db
        .prepare(`DELETE FROM ${source} WHERE id=? AND locale=? AND ${guard}`)
        .bind(id, locale, version),
      db
        .prepare(
          `INSERT INTO ${source} (${names.join(",")}) SELECT ${names.map(() => "?").join(",")} WHERE ${guard}`,
        )
        .bind(...values, version),
      db
        .prepare(`DELETE FROM content_links WHERE collection=? AND id=? AND locale=? AND ${guard}`)
        .bind(name, id, locale, version),
    );
    if (mediaEnabled) {
      statements.push(
        db
          .prepare(`DELETE FROM content_media WHERE id=? AND locale=? AND ${guard}`)
          .bind(id, locale, version),
      );
      if (!withdrawn) {
        const ids = new Set(mediaReferences(collection.fields, data).values());
        if (ids.size)
          statements.push(
            db
              .prepare(`INSERT INTO content_media(asset,id,locale)
            SELECT value,?,? FROM json_each(?) WHERE ${guard}`)
              .bind(id, locale, JSON.stringify([...ids]), version),
          );
      }
    }
    const links = references(collection, data).filter((link) => link.many);
    if (!withdrawn && links.length) {
      statements.push(
        db
          .prepare(`INSERT INTO content_links (collection,id,locale,field,position,target)
        SELECT ?,?,?,json_extract(value,'$.field'),json_extract(value,'$.position'),json_extract(value,'$.target')
        FROM json_each(?) WHERE ${guard}`)
          .bind(name, id, locale, JSON.stringify(links), version),
      );
    }
  }

  async function publish(locale: string, data: Values) {
    project(locale, data, "publish");
    unschedule(locale);
    if (Object.values(collection.fields).every((field) => field.localized)) return;
    // A shared correction updates only the live fields of other locales. A
    // later scheduled snapshot must never roll back the corrected values.
    const sharedFields = valuesFor(collection, data, false);
    const current = JSON.stringify(sharedFields);
    const peers = await db
      .prepare(`SELECT locale,data,'live' AS source FROM ${table(name)}
       WHERE id=?1 AND locale<>?2 AND withdrawn=0
       UNION ALL SELECT s.locale,r.data,'scheduled' FROM content_schedule s
       JOIN content_revisions r ON r.revision=s.revision
       WHERE s.id=?1 AND s.locale<>?2`)
      .bind(id, locale)
      .all<{ locale: string; data: string; source: "live" | "scheduled" }>();
    for (const peer of peers.results) {
      const snapshot = decodeValues(peer.data);
      if (JSON.stringify(valuesFor(collection, snapshot, false)) === current) continue;
      if (peer.source === "scheduled") cancel(peer.locale, snapshot);
      else
        project(
          peer.locale,
          { ...sharedFields, ...valuesFor(collection, snapshot, true) },
          "publish",
        );
    }
  }

  return { statements, edit, project, cancel, schedule, unschedule, publish };
}
