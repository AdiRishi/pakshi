import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { replaceMediaReferences } from "@pakshi/media-runtime/references";
import {
  mediaReferences,
  type Collection,
  type Revision,
  type Values,
} from "@repo/content-contract";
import * as Equal from "effect/Equal";

import type { DraftRow } from "./drafts.js";
import {
  column,
  decodeValues,
  reviewedFields,
  scalarFields,
  storedCollection,
  table,
} from "./schema.js";
import { references, retainHidden, visibleValues } from "./values.js";

interface Mutation {
  db: D1Database;
  collection: Collection;
  name: string;
  id: string;
  previous: DraftRow | undefined;
  actor: string;
  edit: { locale: string; action: "save" | "restore"; data: Values } | undefined;
  match?: { collection: string; field: string; value: string; id: string };
}

// D1 does not roll a batch back when an UPDATE matches zero rows. Only a
// successful compare-and-set installs the fresh version that gates all writes.
export function changes({ db, collection, name, id, previous, actor, edit, match }: Mutation) {
  const { fields } = collection;
  const draft = edit && {
    locale: edit.locale,
    action: edit.action,
    shared: retainHidden(
      fields,
      decodeValues(previous?.shared ?? "{}"),
      visibleValues(fields, edit.data, false),
    ),
    translated: retainHidden(
      fields,
      decodeValues(previous?.translation ?? "{}"),
      visibleValues(fields, edit.data, true),
    ),
  };
  const shared = draft ? JSON.stringify(draft.shared) : previous?.shared;
  const version = crypto.randomUUID();
  const now = Date.now();
  const guard = "EXISTS (SELECT 1 FROM content_entries WHERE version=?)";
  const uniqueMatch = match
    ? ` AND ?=(SELECT min(id) FROM content_entries
        WHERE collection=? AND json_extract(shared,?)=? HAVING count(*)=1)`
    : "";
  const statements: [D1PreparedStatement, ...D1PreparedStatement[]] = [
    previous === undefined
      ? db
          .prepare(
            "INSERT INTO content_entries (id,collection,shared,version,updated_at) VALUES (?,?,?,?,?)",
          )
          .bind(id, name, shared, version, now)
      : db
          .prepare(
            "UPDATE content_entries SET version=?,shared=?,updated_at=? WHERE id=? AND version=?" +
              uniqueMatch,
          )
          .bind(
            version,
            shared,
            now,
            id,
            previous.version,
            ...(match ? [match.id, match.collection, "$." + match.field, match.value] : []),
          ),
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

  if (draft) {
    const { locale, action, translated } = draft;
    statements.push(
      db
        .prepare(`INSERT INTO content_translations (id,locale,data)
      SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(id,locale) DO UPDATE SET data=excluded.data`)
        .bind(id, locale, JSON.stringify(translated), version),
    );
    record(locale, action, { ...draft.shared, ...translated });
  }

  let storage: Collection | undefined;
  async function projectionFor(data: Values) {
    if (!storage && Object.keys(data).some((key) => !Object.hasOwn(fields, key)))
      storage = await storedCollection(db, name);
    return storage ?? collection;
  }

  // Hidden draft values may be unreviewed. A new translation inherits only shared live values.
  async function publication(data: Values) {
    if (previous?.live) return retainHidden(fields, decodeValues(previous.live), data);
    const peer = await db
      .prepare(`SELECT data FROM ${table(name)} WHERE id=? AND withdrawn=0 LIMIT 1`)
      .bind(id)
      .first<string>("data");
    if (!peer) return data;
    const snapshot = decodeValues(peer);
    const projection = await projectionFor(snapshot);
    return retainHidden(fields, visibleValues(projection.fields, snapshot, false), data);
  }

  async function schedule(locale: string, data: Values, due: number) {
    const revision = record(locale, "schedule", await publication(data));
    statements.push(
      db
        .prepare(`INSERT INTO content_schedule (id,locale,revision,due,reviewed)
      SELECT ?,?,?,?,? WHERE ${guard}
      ON CONFLICT(id,locale) DO UPDATE SET revision=excluded.revision,due=excluded.due,reviewed=excluded.reviewed`)
        .bind(id, locale, revision, due, JSON.stringify(Object.keys(fields)), version),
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

  async function project(locale: string, data: Values, action: "publish" | "withdraw") {
    const projection = await projectionFor(data);
    const revision = record(locale, action, data);
    const source = table(name);
    const withdrawn = action === "withdraw";
    const scalars = scalarFields(projection);
    const names = [
      "locale",
      "revision",
      "data",
      "withdrawn",
      ...scalars.map(([key]) => column(key)),
    ];
    const values = [
      locale,
      revision,
      JSON.stringify(withdrawn ? {} : data),
      Number(withdrawn),
      ...scalars.map(([key, field]) => {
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
          `INSERT INTO ${source} (id,${names.join(",")})
           SELECT id,${names.map(() => "?").join(",")} FROM content_entries WHERE version=?`,
        )
        .bind(...values, version),
      db
        .prepare(`DELETE FROM content_links WHERE collection=? AND id=? AND locale=? AND ${guard}`)
        .bind(name, id, locale, version),
      ...replaceMediaReferences(db, {
        id,
        locale,
        assets: withdrawn ? [] : mediaReferences(projection.fields, data).values(),
        guard,
        version,
      }),
    );
    const links = references(projection, data).filter((link) => link.many);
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
    await project(locale, await publication(data), "publish");
    unschedule(locale);
    if (Object.values(fields).every((field) => field.localized)) return;
    // A shared correction updates only the live fields of other locales. A
    // later scheduled snapshot must never roll back the corrected values.
    const sharedFields = visibleValues(fields, data, false);
    const peers = await db
      .prepare(`SELECT locale,data,'live' AS source,NULL AS reviewed FROM ${table(name)}
       WHERE id=?1 AND locale<>?2 AND withdrawn=0
       UNION ALL SELECT s.locale,r.data,'scheduled',s.reviewed FROM content_schedule s
       JOIN content_revisions r ON r.revision=s.revision
       WHERE s.id=?1 AND s.locale<>?2`)
      .bind(id, locale)
      .all<{
        locale: string;
        data: string;
        source: "live" | "scheduled";
        reviewed: string | null;
      }>();
    for (const peer of peers.results) {
      const snapshot = decodeValues(peer.data);
      const common = reviewedFields(fields, peer.reviewed);
      if (Equal.equals(visibleValues(common, snapshot, false), visibleValues(common, sharedFields)))
        continue;
      if (peer.source === "scheduled") cancel(peer.locale, snapshot);
      else
        await project(
          peer.locale,
          retainHidden(fields, snapshot, {
            ...sharedFields,
            ...visibleValues(fields, snapshot, true),
          }),
          "publish",
        );
    }
  }

  return { statements, project, cancel, schedule, unschedule, publish };
}
