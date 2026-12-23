import type { D1Database } from "@cloudflare/workers-types";
import type { Draft, DraftPage, DraftQuery, Fields, Revision } from "@repo/content-contract";
import { storageKey } from "@repo/fields";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { decodeValues, digest, table } from "./schema.js";
import { visibleValues } from "./values.js";

export function versionOf(version: string, locale: string, fields: Fields) {
  // Preserve existing review tokens unless the name or its storage identity changes.
  const names = Object.entries(fields).map(([name, field]) => {
    const key = storageKey(name, field);
    return key === name ? name : name + ":" + key;
  });
  return digest(JSON.stringify([version, locale, names.sort()]));
}

export interface DraftRow {
  id: string;
  version: string;
  shared: string;
  translation: string | null;
  revision: string | null;
  live: string | null;
  updatedAt: number;
  scheduledAt: number | null;
  scheduledRevision: string | null;
}

export function selectDraft(collection: string) {
  return `SELECT e.id,e.version,e.shared,e.updated_at AS updatedAt,
    t.data AS translation,l.revision,l.data AS live,s.due AS scheduledAt, s.revision AS scheduledRevision
    FROM content_entries e
    LEFT JOIN content_translations t ON t.id=e.id AND t.locale=?1
    LEFT JOIN ${table(collection)} l ON l.id=e.id AND l.locale=?1 AND l.withdrawn=0
    LEFT JOIN content_schedule s ON s.id=e.id AND s.locale=?1
    WHERE e.collection=?2`;
}

export function draftValues(row: DraftRow) {
  return { ...decodeValues(row.shared), ...decodeValues(row.translation ?? "{}") };
}

export async function readDraft(
  collection: string,
  fields: Fields,
  locale: string,
  row: DraftRow,
): Promise<Draft> {
  const { id, live, revision, updatedAt, scheduledAt } = row;
  return {
    collection,
    id,
    locale,
    updatedAt,
    scheduledAt,
    version: await versionOf(row.version, locale, fields),
    data: visibleValues(fields, draftValues(row)),
    live:
      live && revision
        ? { collection, id, locale, revision, data: visibleValues(fields, decodeValues(live)) }
        : null,
  };
}

export class InvalidDraftCursor extends Error {
  readonly _tag = "InvalidDraftCursor";
}

const parseCursor = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      time: Schema.Natural,
      scope: Schema.String,
    }),
  ),
);

export function draftQueries(db: D1Database) {
  function select(collection: string, id: string, locale: string) {
    return db.prepare(selectDraft(collection) + " AND e.id=?3").bind(locale, collection, id);
  }

  async function drafts(
    collection: string,
    fields: Fields,
    { locale, q, cursor }: DraftQuery,
  ): Promise<DraftPage> {
    const size = 25;
    const search = q?.trim() ?? "";
    const scope = await digest(
      JSON.stringify([
        collection,
        locale,
        search,
        await db.prepare("SELECT id FROM content_environment").first<string>("id"),
      ]),
    );
    const params: (string | number)[] = [locale, collection];
    let sql = selectDraft(collection);
    if (cursor) {
      const after = parseCursor(cursor);
      if (Option.isNone(after) || after.value.scope !== scope) throw new InvalidDraftCursor();
      sql += " AND (e.updated_at,e.id)<(?,?)";
      params.push(after.value.time, after.value.id);
    }
    if (search) {
      sql += ` AND (e.id=? OR EXISTS (
        SELECT 1 FROM json_each(e.shared) f, json_tree(json_quote(f.value)) v
        WHERE f.key IN (SELECT value FROM json_each(?)) AND instr(lower(v.atom), lower(?))
        UNION ALL SELECT 1 FROM json_each(t.data) f, json_tree(json_quote(f.value)) v
        WHERE f.key IN (SELECT value FROM json_each(?)) AND instr(lower(v.atom), lower(?))))`;
      const keys = JSON.stringify(
        Object.entries(fields).map(([name, field]) => storageKey(name, field)),
      );
      params.push(search, keys, search, keys, search);
    }
    const page = await db
      .prepare(sql + " ORDER BY e.updated_at DESC,e.id DESC LIMIT ?")
      .bind(...params, size + 1)
      .all<DraftRow>();
    const last = page.results[size - 1];
    return {
      items: await Promise.all(
        page.results.slice(0, size).map((row) => readDraft(collection, fields, locale, row)),
      ),
      nextCursor:
        page.results.length > size && last
          ? JSON.stringify({ scope, id: last.id, time: last.updatedAt })
          : null,
    };
  }

  async function history(
    collection: string,
    fields: Fields,
    id: string,
    locale: string,
  ): Promise<Revision[]> {
    const rows = await db
      .prepare(`SELECT r.revision AS id,r.locale,r.data,r.action,r.actor,r.created_at AS createdAt
      FROM content_revisions r JOIN content_entries e ON e.id=r.id
      WHERE e.collection=? AND r.id=? AND r.locale=? ORDER BY r.created_at DESC,r.rowid DESC`)
      .bind(collection, id, locale)
      .all<Omit<Revision, "data"> & { data: string }>();
    return rows.results.map((row) => ({
      ...row,
      data: visibleValues(fields, decodeValues(row.data)),
    }));
  }

  return { drafts, history, select };
}
