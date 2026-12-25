import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, ensure, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";

const Database = Schema.Struct({ uuid: Schema.String, name: Schema.String });

export const findDatabase = Effect.fn("findDatabase")(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* call({
    doing: "list the databases",
    permission: "D1: Edit",
    method: "GET",
    path: `/accounts/${id}/d1/database`,
    query: { name, per_page: "100" },
    answer: Schema.Array(Database),
  });
  // The filter also finds longer names.
  return found.find((database) => database.name === name)?.uuid ?? null;
});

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

/** Runs statements that have no values from outside in them. */
export const runStatements = Effect.fn("runStatements")(function* (
  uuid: string,
  statements: readonly string[],
) {
  const { id } = yield* Account;
  yield* call({
    doing: "write into the site's database",
    permission: "D1: Edit",
    method: "POST",
    path: `/accounts/${id}/d1/database/${uuid}/query`,
    body: { sql: statements.join(";\n") },
    answer: Schema.Unknown,
  });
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

/** Cloudflare only deletes a bucket that is empty. */
export const deleteBucket = Effect.fn("deleteBucket")(function* (name: string) {
  const { id } = yield* Account;
  const doing = `delete the bucket ${name}`;
  const permission = "Workers R2 Storage: Edit";
  const bucket = `/accounts/${id}/r2/buckets/${name}`;
  const started = yield* call({
    doing,
    permission,
    method: "POST",
    path: `${bucket}/jobs`,
    body: { jobType: "prefixDelete", prefix: "" },
    answer: Job,
  });
  if (started.status !== "COMPLETED")
    yield* call({
      doing,
      permission,
      method: "GET",
      path: `${bucket}/jobs/${started.id}`,
      answer: Job,
    }).pipe(
      Effect.repeat({
        until: ({ status }) => status === "COMPLETED",
        schedule: Schedule.spaced("2 seconds").pipe(Schedule.upTo({ duration: "10 minutes" })),
      }),
      Effect.filterOrFail(
        ({ status }) => status === "COMPLETED",
        () =>
          new CloudflareError({
            doing,
            status: 503,
            codes: [],
            detail: "It is still deleting the files.",
          }),
      ),
    );
  yield* orNull(
    call({ doing, permission, method: "DELETE", path: bucket, answer: Schema.Unknown }),
  );
});
