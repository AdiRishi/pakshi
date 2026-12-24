import type { D1Database } from "@cloudflare/workers-types";
import {
  mediaReferences,
  validateConfig,
  validateValues,
  type Change,
  type ContentConfig,
  type Decision,
  type DraftQuery,
  type Entry,
  type Restore,
  type Schedule,
  type Values,
  type Write,
} from "@repo/content-contract";
import { storageKey } from "@repo/fields";
import { initializeCollections } from "@repo/schema-plan";

import { changes } from "./changes.js";
import { draftQueries, draftValues, readDraft, versionOf, type DraftRow } from "./drafts.js";
import { publicQueries } from "./queries.js";
import {
  collectionByKey,
  column,
  decodeValues,
  digest,
  planSchema,
  storedCollection,
} from "./schema.js";
import { missingReferences, storedValues, visibleValues } from "./values.js";

export { InvalidDraftCursor } from "./drafts.js";

type Operation =
  | { action: "save"; input: Write }
  | { action: "publish" | "withdraw" | "cancel"; input: Decision }
  | { action: "schedule"; input: Schedule }
  | { action: "restore"; input: Restore }
  | { action: "due"; input: Decision; data: Values; reviewed: string | null };

function invalid(key: string, code: string): Change {
  return { status: "invalid", errors: { [key]: code } };
}

interface Media {
  preview(ids: readonly string[]): Promise<NonNullable<Entry["previewImages"]>>;
}

export function makeContent(db: D1Database, config: ContentConfig, media?: Media) {
  const collections = new Map(Object.entries(config.collections));
  const staff = draftQueries(db);
  const { list, get, known, published, titles, previewEntry } = publicQueries(db, config);

  async function lookup(name: string, id: string, locale: string) {
    const collection = collections.get(name);
    if (!collection || !config.locales.includes(locale)) return null;
    const row = await staff.select(name, id, locale).first<DraftRow>();
    return (
      row && {
        row,
        draft: await readDraft(name, collection.fields, locale, row),
      }
    );
  }

  async function mutate(name: string, operation: Operation, actor: string): Promise<Change> {
    const visible = collections.get(name);
    if (!visible) return { status: "missing" };
    const { action, input } = operation;
    const { locale } = input;
    if (!config.locales.includes(locale)) return invalid("locale", "locale");
    const id = input.id ?? crypto.randomUUID();
    const current = input.id === undefined ? null : await lookup(name, id, locale);
    if (input.id !== undefined && !current) return { status: "missing" };
    if (current?.draft.version !== input.version) return { status: "conflict" };

    // A missing reviewed value is a removal. Unreviewed fields inherit the live value.
    const collection =
      action === "due" ? await storedCollection(db, name, operation.reviewed) : visible;
    let data: Values = current?.draft.data ?? {};
    if (action === "save") data = input.data;
    if ((action === "cancel" || action === "withdraw") && current) data = draftValues(current.row);
    if (operation.action === "due") data = visibleValues(collection.fields, operation.data);
    if (action === "restore") {
      const revision = await db
        .prepare("SELECT data FROM content_revisions WHERE id=? AND locale=? AND revision=?")
        .bind(id, locale, input.revision)
        .first<string>("data");
      if (!revision) return { status: "missing" };
      data = visibleValues(collection.fields, decodeValues(revision));
    }
    if (action === "schedule" && input.at <= Date.now()) return invalid("at", "schedule");
    if (action === "cancel" && !current?.draft.scheduledAt) return { status: "missing" };
    const edit = action === "save" || action === "restore";
    const publish = action === "publish" || action === "due";
    if (edit || publish || action === "schedule") {
      const errors = validateValues(collection.fields, data, !edit);
      if (Object.keys(errors).length) return { status: "invalid", errors };
      const missing = await missingReferences(db, collection, data);
      if (Object.keys(missing).length) return { status: "invalid", errors: missing };
      data = storedValues(collection.fields, data);
    }
    const transaction = changes({
      db,
      collection: collectionByKey(collection),
      name,
      id,
      previous: current?.row,
      actor,
      edit: edit ? { locale, action, data } : undefined,
    });
    if (action === "schedule") await transaction.schedule(locale, data, input.at);
    if (action === "cancel") transaction.cancel(locale, data);
    if (action === "withdraw") {
      await transaction.project(locale, data, "withdraw");
      transaction.unschedule(locale);
    }
    if (publish) await transaction.publish(locale, data);
    transaction.statements.push(staff.select(name, id, locale));
    try {
      const result = await db.batch<DraftRow>(transaction.statements);
      if (!result[0]?.meta.changes) return { status: "conflict" };
      const row = result.at(-1)?.results[0];
      if (!row) throw new Error("Missing saved draft");
      return { status: "saved", draft: await readDraft(name, visible.fields, locale, row) };
    } catch (error) {
      if (error instanceof Error) {
        const duplicate = /content_unique_(f_[0-9a-f]+)/u.exec(error.message)?.[1];
        if (duplicate) {
          for (const [name, field] of Object.entries(collection.fields)) {
            if (column(storageKey(name, field)) === duplicate) return invalid(name, "unique");
          }
        }
      }
      throw error;
    }
  }

  async function drain(canPublish: (actor: string) => Promise<boolean>) {
    await db.prepare("DELETE FROM content_previews WHERE expires_at<=?").bind(Date.now()).run();
    const due = await db
      .prepare(`SELECT e.id,e.collection,s.locale,s.revision,s.reviewed,r.actor,r.data
      FROM content_schedule s JOIN content_entries e ON e.id=s.id
      JOIN content_revisions r ON r.revision=s.revision
      WHERE s.due<=? AND e.collection IN (SELECT value FROM json_each(?))
      ORDER BY s.due LIMIT 10`)
      .bind(Date.now(), JSON.stringify([...collections.keys()]))
      .all<{
        id: string;
        collection: string;
        locale: string;
        revision: string;
        reviewed: string | null;
        actor: string;
        data: string;
      }>();
    for (const { id, collection, locale, actor, revision, data, reviewed } of due.results) {
      const current = await lookup(collection, id, locale);
      if (current?.row.scheduledRevision !== revision) continue;
      const input = { id, locale, version: current.draft.version };
      if (await canPublish(actor)) {
        const result = await mutate(
          collection,
          { action: "due", input, data: decodeValues(data), reviewed },
          actor,
        );
        if (result.status !== "invalid") continue;
      }
      await mutate(collection, { action: "cancel", input }, actor);
    }
  }

  async function issuePreview(name: string, input: Decision) {
    const current = await lookup(name, input.id, input.locale);
    if (!current || current.draft.version !== input.version) return null;
    const token = crypto.randomUUID();
    const expiresAt = Date.now() + 60_000;
    const issued = await db
      .prepare(`INSERT INTO content_previews (digest,id,locale,version,expires_at)
      SELECT ?,id,?,?,? FROM content_entries WHERE version=?`)
      .bind(await digest(token), input.locale, input.version, expiresAt, current.row.version)
      .run();
    return issued.meta.changes ? { token, expiresAt } : null;
  }

  async function setPreviewRelease(release: string) {
    await db.batch([
      db
        .prepare(
          "DELETE FROM content_previews WHERE (SELECT release FROM content_preview_release) <> ?",
        )
        .bind(release),
      db.prepare("UPDATE content_preview_release SET release=? WHERE singleton=1").bind(release),
    ]);
  }

  async function preview(token: string, fallback = false, release = "") {
    const grant = await db
      .prepare(
        `DELETE FROM content_previews WHERE digest=? AND expires_at>?
        AND (SELECT release FROM content_preview_release)=? RETURNING id,locale,version`,
      )
      .bind(await digest(token), Date.now(), release)
      .first<{ id: string; locale: string; version: string }>();
    if (!grant) return null;
    const record = await db
      .prepare(`SELECT e.collection,e.version,e.shared,t.data
      FROM content_entries e LEFT JOIN content_translations t ON e.id=t.id AND t.locale=?
      WHERE e.id=?`)
      .bind(grant.locale, grant.id)
      .first<{ collection: string; version: string; shared: string; data: string | null }>();
    if (!record) return null;
    const collection = collections.get(record.collection);
    if (
      !collection ||
      (await versionOf(record.version, grant.locale, collection.fields)) !== grant.version
    )
      return null;
    const data = visibleValues(collection.fields, {
      ...decodeValues(record.shared),
      ...decodeValues(record.data ?? "{}"),
    });
    const entry = await previewEntry(
      record.collection,
      grant.id,
      grant.locale,
      grant.version,
      data,
      fallback,
    );
    if (!media) return entry;
    const ids = new Set(mediaReferences(collection.fields, data).values());
    return ids.size ? { ...entry, previewImages: await media.preview([...ids]) } : entry;
  }

  function plan() {
    validateConfig(config);
    return planSchema(db, config);
  }

  return {
    plan,
    initialize: () => initializeCollections(db, plan),
    list,
    get,
    known,
    published,
    titles,
    drain,
    setPreviewRelease,
    issuePreview,
    preview,
    async draft(name: string, id: string, locale: string) {
      return (await lookup(name, id, locale))?.draft ?? null;
    },
    async drafts(name: string, query: DraftQuery) {
      const collection = collections.get(name);
      if (!collection || !config.locales.includes(query.locale))
        return { items: [], nextCursor: null };
      return staff.drafts(name, collection.fields, query);
    },
    async history(name: string, id: string, locale: string) {
      const collection = collections.get(name);
      return collection ? staff.history(name, collection.fields, id, locale) : [];
    },
    save: (name: string, input: Write, actor: string) =>
      mutate(name, { action: "save", input }, actor),
    publish: (name: string, input: Decision, actor: string) =>
      mutate(name, { action: "publish", input }, actor),
    withdraw: (name: string, input: Decision, actor: string) =>
      mutate(name, { action: "withdraw", input }, actor),
    cancel: (name: string, input: Decision, actor: string) =>
      mutate(name, { action: "cancel", input }, actor),
    schedule: (name: string, input: Schedule, actor: string) =>
      mutate(name, { action: "schedule", input }, actor),
    restore: (name: string, input: Restore, actor: string) =>
      mutate(name, { action: "restore", input }, actor),
  };
}
