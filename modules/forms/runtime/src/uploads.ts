import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { UploadInput, type PublishedForm, type UploadResult } from "@repo/forms-contract";
import { guestUploadLimit, maxFileBytes } from "@repo/forms-contract/projection";
import { Effect, Schema } from "effect";

import { acceptsFilename, readFile } from "./file-content.js";

type Database = Pick<D1Database, "prepare">;
export type Files = Pick<R2Bucket, "put" | "get" | "delete">;
const hour = 60 * 60 * 1000;
const environmentLimit = { count: 256, bytes: 256 * 1024 * 1024 };
const validInput = Schema.is(UploadInput);

export const table = `CREATE TABLE IF NOT EXISTS forms_uploads (
  id TEXT PRIMARY KEY,
  form TEXT NOT NULL,
  revision INTEGER NOT NULL,
  question TEXT NOT NULL,
  owner TEXT NOT NULL,
  filename TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL CHECK(size BETWEEN 1 AND ${maxFileBytes}),
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('receiving','writing','ready','discarding')),
  receipt TEXT REFERENCES forms_submissions(receipt),
  UNIQUE(receipt, question),
  FOREIGN KEY(form, revision) REFERENCES forms_revisions(form, revision),
  CHECK(receipt IS NULL OR status='ready')
) STRICT`;

export const pending = `CREATE INDEX IF NOT EXISTS forms_pending_uploads
  ON forms_uploads(expires_at, owner, size) WHERE receipt IS NULL`;

// A sweep must not delete an object while its R2 put can still finish.
export const expireObsolete = `UPDATE forms_uploads SET expires_at = 0
  WHERE receipt IS NULL AND form = ?1 AND status IN ('receiving', 'ready')
    AND revision < (SELECT max(revision) FROM forms_revisions WHERE form = ?1)`;

export const missing = `SELECT key AS question FROM json_each(?4) AS answer
  WHERE NOT EXISTS (SELECT 1 FROM forms_uploads
    WHERE id = answer.value AND question = answer.key AND form = ?1 AND revision = ?2
      AND owner = ?3 AND status = 'ready' AND receipt IS NULL AND expires_at > unixepoch() * 1000)`;

export function claim(db: Database, receipt: string, uploads: string) {
  return db
    .prepare(`UPDATE forms_uploads SET receipt = ?1
      WHERE id IN (SELECT value FROM json_each(?2))
        AND EXISTS (SELECT 1 FROM forms_submissions WHERE receipt = ?1)`)
    .bind(receipt, uploads);
}

function key(id: string) {
  return "forms/" + id;
}

async function sweep(db: Database, files: Files, guestId: string | null = null) {
  const expired = await db
    .prepare(`UPDATE forms_uploads SET status = 'discarding'
      WHERE id IN (SELECT id FROM forms_uploads
        WHERE receipt IS NULL AND expires_at <= unixepoch() * 1000
        ORDER BY owner = ? DESC, expires_at LIMIT 25) RETURNING id`)
    .bind(guestId)
    .all<{ id: string }>();
  const ids = expired.results.map(({ id }) => id);
  return ids.length ? discard(db, files, ids) : 0;
}

async function discard(db: Database, files: Files, ids: string[]) {
  await files.delete(ids.map(key));
  const result = await db
    .prepare(`DELETE FROM forms_uploads
      WHERE status = 'discarding' AND id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids))
    .run();
  return result.meta.changes;
}

const reserve = `INSERT INTO forms_uploads
    (id, form, revision, question, owner, filename, type, size, expires_at, status)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, unixepoch() * 1000 + ${10 * 60 * 1000}, 'receiving'
  WHERE ?3 = (SELECT max(revision) FROM forms_revisions WHERE form = ?2)
    AND (SELECT count(*) < ${environmentLimit.count} AND total(size) + ?8 <= ${environmentLimit.bytes}
      FROM forms_uploads WHERE receipt IS NULL)
    AND (SELECT count(*) < ${guestUploadLimit.count} AND total(size) + ?8 <= ${guestUploadLimit.bytes}
      FROM forms_uploads WHERE receipt IS NULL AND owner = ?5)`;

async function store(db: Database, files: Files, id: string, input: UploadInput, request: Request) {
  const bytes = await readFile(request, input);
  if (!bytes) {
    await db
      .prepare("DELETE FROM forms_uploads WHERE id = ? AND status = 'receiving'")
      .bind(id)
      .run();
    return false;
  }
  // The reader may have lost its reservation to a sweep while waiting for bytes.
  // Give the R2 write a fresh deadline so a later sweep can recover a crashed writer.
  const writing = await db
    .prepare(`UPDATE forms_uploads
      SET status = 'writing', expires_at = unixepoch() * 1000 + ${hour}
      WHERE id = ? AND status = 'receiving' AND expires_at > unixepoch() * 1000`)
    .bind(id)
    .run();
  if (!writing.meta.changes) return false;
  await files.put(key(id), bytes);
  const ready = await db
    .prepare(`UPDATE forms_uploads
      SET status = 'ready', expires_at = unixepoch() * 1000 + ${hour}
      WHERE id = ? AND status = 'writing' AND expires_at > unixepoch() * 1000
        AND revision = (SELECT max(revision) FROM forms_revisions WHERE form = forms_uploads.form)`)
    .bind(id)
    .run();
  if (ready.meta.changes) return true;
  await db
    .prepare(`UPDATE forms_uploads SET status = 'discarding', expires_at = 0
      WHERE id = ? AND status = 'writing'`)
    .bind(id)
    .run();
  await discard(db, files, [id]);
  return false;
}

export function makeUploads(
  db: Database,
  files: Files | undefined,
  get: (name: string) => Effect.Effect<PublishedForm | null>,
) {
  const upload: (
    name: string,
    input: UploadInput,
    request: Request,
    guestId: string,
  ) => Effect.Effect<UploadResult> = Effect.fnUntraced(
    function* (name, input, request, guestId): Effect.fn.Return<UploadResult> {
      if (!files || !guestId) return { status: "forbidden" };
      const form = yield* get(name);
      if (!form || !validInput(input)) return { status: "invalid", errors: { form: "file" } };
      if (form.revision !== input.revision) return { status: "changed", form };
      const question = form.questions.find(({ id }) => id === input.question);
      const invalid = { status: "invalid", errors: { [input.question]: "file" } } as const;
      if (
        question?.control !== "file" ||
        !question.accept.includes(input.type) ||
        input.size > question.maxBytes ||
        !acceptsFilename(input)
      )
        return invalid;
      const id = crypto.randomUUID();
      const reservation = db
        .prepare(reserve)
        .bind(
          id,
          name,
          input.revision,
          input.question,
          guestId,
          input.filename,
          input.type,
          input.size,
        );
      const reserved = yield* Effect.promise(async () => {
        if ((await reservation.run()).meta.changes) return true;
        // A concurrent upload can finish deleting the same files first.
        await sweep(db, files, guestId);
        return (await reservation.run()).meta.changes > 0;
      });
      if (reserved && (yield* Effect.promise(() => store(db, files, id, input, request)))) {
        return { status: "uploaded", id };
      }
      const latest = yield* get(name);
      if (latest && latest.revision !== input.revision) return { status: "changed", form: latest };
      return reserved ? invalid : { status: "limited" };
    },
  );

  const download = Effect.fnUntraced(function* (receipt: string, question: string) {
    if (!files) return null;
    const row = yield* Effect.promise(() =>
      db
        .prepare(`SELECT id, filename FROM forms_uploads
          WHERE receipt = ? AND question = ?`)
        .bind(receipt, question)
        .first<{ id: string; filename: string }>(),
    );
    if (!row) return null;
    const object = yield* Effect.promise(() => files.get(key(row.id)));
    if (!object) return null;
    const filename = encodeURIComponent(row.filename).replace(
      /['()*]/gu,
      (char) => "%" + char.charCodeAt(0).toString(16),
    );
    return new Response(object.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''" + filename,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return {
    upload,
    download,
    sweep: () => (files ? Effect.promise(() => sweep(db, files)) : Effect.succeed(0)),
  };
}
