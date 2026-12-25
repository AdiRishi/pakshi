import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, ensure, orNull } from "./client.ts";

const Database = Schema.Struct({ uuid: Schema.String, name: Schema.String });

const databasesAtOnce = 1000;

/** The databases with `part` in their name. Cloudflare gives them by numbered pages. */
export const listDatabases = Effect.fn("listDatabases")(function* (part: string) {
  const { id } = yield* Account;
  const all: (typeof Database.Type)[] = [];
  for (let page = 1; ; page += 1) {
    const found = yield* call({
      doing: "list the databases",
      permission: "D1: Edit",
      method: "GET",
      path: `/accounts/${id}/d1/database`,
      query: { name: part, page: String(page), per_page: String(databasesAtOnce) },
      answer: Schema.Array(Database),
    });
    all.push(...found);
    if (found.length < databasesAtOnce) return all;
  }
});

export const findDatabase = (name: string) =>
  Effect.map(
    listDatabases(name),
    (found) => found.find((database) => database.name === name)?.uuid ?? null,
  );

export const createDatabase = Effect.fn("createDatabase")(function* (name: string) {
  const { id } = yield* Account;
  const create = call({
    doing: `create the database ${name}`,
    permission: "D1: Edit",
    method: "POST",
    path: `/accounts/${id}/d1/database`,
    body: { name },
    answer: Database,
  });
  return yield* ensure(
    Effect.map(create, ({ uuid }) => uuid),
    findDatabase(name),
    7502,
  );
});

export const deleteDatabase = Effect.fn("deleteDatabase")(function* (name: string, uuid: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the database ${name}`,
      permission: "D1: Edit",
      method: "DELETE",
      path: `/accounts/${id}/d1/database/${uuid}`,
      answer: Schema.Unknown,
    }),
  );
});

export const findBucket = Effect.fn("findBucket")(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the bucket ${name}`,
      permission: "Workers R2 Storage: Edit",
      method: "GET",
      path: `/accounts/${id}/r2/buckets/${name}`,
      answer: Schema.Struct({ name: Schema.String }),
    }),
  );
  return found?.name ?? null;
});

export const createBucket = Effect.fn("createBucket")(function* (name: string) {
  const { id } = yield* Account;
  const create = call({
    doing: `create the bucket ${name}`,
    permission: "Workers R2 Storage: Edit",
    method: "POST",
    path: `/accounts/${id}/r2/buckets`,
    body: { name },
    answer: Schema.Struct({ name: Schema.String }),
  });
  yield* ensure(
    Effect.map(create, (created) => created.name),
    findBucket(name),
    10004,
  );
});

const Job = Schema.Struct({ id: Schema.String, status: Schema.String });

/**
 * Deletes the files whose key starts with `prefix`, however many there are. `false` if Cloudflare
 * still works on it after `patience`. Asking again then does no harm.
 */
export const deleteFiles = Effect.fn("deleteFiles")(function* (
  bucket: string,
  prefix: string,
  patience: Duration.Input,
) {
  const { id } = yield* Account;
  const doing = `delete the files of the bucket ${bucket}`;
  const permission = "Workers R2 Storage: Edit";
  const jobs = `/accounts/${id}/r2/buckets/${bucket}/jobs`;
  const started = yield* call({
    doing,
    permission,
    method: "POST",
    path: jobs,
    body: { jobType: "prefixDelete", prefix },
    answer: Job,
  });
  if (started.status === "COMPLETED") return true;
  const { status } = yield* call({
    doing,
    permission,
    method: "GET",
    path: `${jobs}/${started.id}`,
    answer: Job,
  }).pipe(
    Effect.repeat({
      until: ({ status }) => status === "COMPLETED",
      schedule: Schedule.spaced("2 seconds").pipe(Schedule.upTo({ duration: patience })),
    }),
  );
  return status === "COMPLETED";
});

/** Cloudflare only deletes a bucket that is empty. `false` as in `deleteFiles`. */
export const deleteBucket = Effect.fn("deleteBucket")(function* (
  name: string,
  patience: Duration.Input,
) {
  const { id } = yield* Account;
  if (!(yield* deleteFiles(name, "", patience))) return false;
  yield* orNull(
    call({
      doing: `delete the bucket ${name}`,
      permission: "Workers R2 Storage: Edit",
      method: "DELETE",
      path: `/accounts/${id}/r2/buckets/${name}`,
      answer: Schema.Unknown,
    }),
  );
  return true;
});
