import type { Database, Files, Limiter } from "@pakshi/runtime";
import type { SubmitInput, UploadInput, UploadResult } from "@repo/forms-contract";
import { guestUploadLimit } from "@repo/forms-contract/projection";
import { and, eq, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { acceptsFilename, readFile } from "./file-content.js";
import type { Questions } from "./questions.js";
import type { Visitor } from "./submit.js";
import { revisions, uploads } from "./tables.js";

type Query = Database["Service"]["db"];

const minute = 60_000;
const hour = 60 * minute;
const batchSize = 25;
const environmentLimit = { count: 256, bytes: 256 * 1024 * 1024 };
const now = sql`unixepoch() * 1000`;
const unclaimed = isNull(uploads.receipt);

const latestRevision = (form: string | typeof uploads.form) =>
  sql`(SELECT max(${revisions.revision}) FROM ${revisions} WHERE ${revisions.form} = ${form})`;

/** Leaves out a file whose write to the bucket can still finish after a sweep. */
export function expireObsolete(db: Query, form: string) {
  return db
    .update(uploads)
    .set({ expiresAt: 0 })
    .where(
      and(
        unclaimed,
        eq(uploads.form, form),
        inArray(uploads.status, ["receiving", "ready"]),
        sql`${uploads.revision} < ${latestRevision(form)}`,
      ),
    );
}

interface FileAnswers {
  readonly form: string;
  readonly revision: number;
  readonly guest: string;
  /** The upload that answers each file question. */
  readonly answers: Readonly<Record<string, SubmitInput["answers"][string] | undefined>>;
}

/** Questions whose upload is not this guest's, not ready, or already used. */
export function missingFiles({ form, revision, guest, answers }: FileAnswers) {
  return sql`SELECT key AS question FROM json_each(${JSON.stringify(answers)}) AS answer
    WHERE NOT EXISTS (SELECT 1 FROM ${uploads} WHERE ${and(
      sql`${uploads.id} = answer.value`,
      sql`${uploads.question} = answer.key`,
      eq(uploads.form, form),
      eq(uploads.revision, revision),
      eq(uploads.guest, guest),
      eq(uploads.status, "ready"),
      unclaimed,
      sql`${uploads.expiresAt} > ${now}`,
    )})`;
}

export function claim(db: Query, { answers }: FileAnswers, receipt: string, accepted: SQL) {
  return db
    .update(uploads)
    .set({ receipt })
    .where(
      and(
        sql`${uploads.id} IN (SELECT value FROM json_each(${JSON.stringify(answers)}))`,
        accepted,
      ),
    );
}

export function openUploads(
  { db, run }: Database["Service"],
  files: Files["Service"],
  limiter: Limiter["Service"],
  questions: Questions,
) {
  const withStatus = (id: string, status: "receiving" | "writing") =>
    and(eq(uploads.id, id), eq(uploads.status, status));

  const discard = Effect.fnUntraced(function* (ids: readonly string[]) {
    if (!ids.length) return;
    yield* files.delete(ids);
    yield* run(
      db
        .delete(uploads)
        .where(and(eq(uploads.status, "discarding"), inArray(uploads.id, [...ids]))),
    );
  });

  const sweepSome = Effect.fnUntraced(function* () {
    const oldest = db
      .select({ id: uploads.id })
      .from(uploads)
      .where(and(unclaimed, lte(uploads.expiresAt, now)))
      .orderBy(uploads.expiresAt, sql`${uploads.size} DESC`)
      .limit(batchSize);
    const expired = yield* run(
      db
        .update(uploads)
        .set({ status: "discarding" })
        .where(inArray(uploads.id, oldest))
        .returning({ id: uploads.id }),
    );
    yield* discard(expired.map(({ id }) => id));
    return expired.length;
  });

  /** Deletes files that no submission claimed in time, or whose submission is gone. */
  const sweep = Effect.fnUntraced(function* () {
    while ((yield* sweepSome()) === batchSize);
  });

  const reserve = Effect.fnUntraced(function* (
    id: string,
    form: string,
    { revision, question, filename, type, size }: UploadInput,
    guest: string,
  ) {
    const room = ({ count, bytes }: typeof environmentLimit, whose: SQL | undefined) =>
      sql`(SELECT count(*) < ${count} AND total(${uploads.size}) + ${size} <= ${bytes}
        FROM ${uploads} WHERE ${and(unclaimed, whose)})`;
    const reserved = yield* run(
      db
        .insert(uploads)
        .select(
          sql`SELECT ${id}, ${form}, ${revision}, ${question}, ${guest}, ${filename}, ${type},
              ${size}, ${now} + ${10 * minute}, 'receiving', NULL
            WHERE ${revision} = ${latestRevision(form)}
              AND ${room(environmentLimit, undefined)}
              AND ${room(
                guestUploadLimit,
                and(eq(uploads.guest, guest), sql`${uploads.expiresAt} > ${now}`),
              )}`,
        )
        .returning({ id: uploads.id }),
    );
    return reserved.length > 0;
  });

  const store = Effect.fnUntraced(function* (id: string, input: UploadInput, request: Request) {
    const bytes = yield* Effect.promise(() => readFile(request, input));
    if (!bytes) {
      yield* run(db.delete(uploads).where(withStatus(id, "receiving")));
      return false;
    }
    // A sweep may have taken the reservation while the bytes arrived. The write gets a new
    // deadline, so a later sweep can remove the file if this Worker stops halfway.
    const writing = yield* run(
      db
        .update(uploads)
        .set({ status: "writing", expiresAt: sql`${now} + ${hour}` })
        .where(and(withStatus(id, "receiving"), sql`${uploads.expiresAt} > ${now}`))
        .returning({ id: uploads.id }),
    );
    if (!writing.length) return false;
    yield* files.put(id, bytes);
    const ready = yield* run(
      db
        .update(uploads)
        .set({ status: "ready", expiresAt: sql`${now} + ${hour}` })
        .where(
          and(
            withStatus(id, "writing"),
            sql`${uploads.expiresAt} > ${now}`,
            sql`${uploads.revision} = ${latestRevision(uploads.form)}`,
          ),
        )
        .returning({ id: uploads.id }),
    );
    if (ready.length) return true;
    yield* run(
      db
        .update(uploads)
        .set({ status: "discarding", expiresAt: 0 })
        .where(withStatus(id, "writing")),
    );
    yield* discard([id]);
    return false;
  });

  const upload = Effect.fnUntraced(function* (
    name: string,
    input: UploadInput,
    request: Request,
    { guest, limitBy }: Visitor,
  ): Effect.fn.Return<UploadResult, Error> {
    const form = yield* questions.get(name);
    if (!form) return { status: "invalid", errors: { form: "file" } };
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
    if (!(yield* limiter.allow("upload:" + limitBy))) return { status: "limited" };
    const id = crypto.randomUUID();
    let reserved = yield* reserve(id, name, input, guest);
    if (!reserved) {
      // Another request may already be deleting the files that would make room.
      yield* sweepSome();
      reserved = yield* reserve(id, name, input, guest);
    }
    if (reserved && (yield* store(id, input, request))) return { status: "uploaded", id };
    const latest = yield* questions.get(name);
    if (latest && latest.revision !== input.revision) return { status: "changed", form: latest };
    return reserved ? invalid : { status: "limited" };
  });

  const download = Effect.fnUntraced(function* (receipt: string, question: string) {
    const [found] = yield* run(
      db
        .select()
        .from(uploads)
        .where(and(eq(uploads.receipt, receipt), eq(uploads.question, question))),
    );
    const file = found && (yield* files.get(found.id));
    if (!file) return null;
    const filename = encodeURIComponent(found.filename).replace(
      /['()*]/gu,
      (char) => "%" + char.charCodeAt(0).toString(16),
    );
    return new Response(file.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''" + filename,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return { upload, download, sweep };
}
