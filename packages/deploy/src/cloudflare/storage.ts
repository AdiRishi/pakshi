import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, ensure, orNull } from "./client.ts";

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

const filePermission = "Workers R2 Storage: Edit";
const fileOf = (account: string, bucket: string, key: string) =>
  `/accounts/${account}/r2/buckets/${bucket}/objects/${encodeURIComponent(key)}`;

/** Puts an empty file into a bucket. */
export const leaveFile = Effect.fn("leaveFile")(function* (bucket: string, key: string) {
  const { id } = yield* Account;
  yield* call({
    doing: `write into the bucket ${bucket}`,
    permission: filePermission,
    method: "PUT",
    path: fileOf(id, bucket, key),
    body: new Uint8Array(),
    answer: Schema.Unknown,
  });
});

/** The keys in a bucket that start with `prefix`, at most a thousand. */
export const listFileKeys = Effect.fn("listFileKeys")(function* (bucket: string, prefix: string) {
  const { id } = yield* Account;
  const found = yield* call({
    doing: `look into the bucket ${bucket}`,
    permission: filePermission,
    method: "GET",
    path: `/accounts/${id}/r2/buckets/${bucket}/objects`,
    query: { prefix, per_page: "1000" },
    answer: Schema.Array(Schema.Struct({ key: Schema.String })),
  });
  return found.map(({ key }) => key);
});

export const deleteFile = Effect.fn("deleteFile")(function* (bucket: string, key: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete a file of the bucket ${bucket}`,
      permission: filePermission,
      method: "DELETE",
      path: fileOf(id, bucket, key),
      answer: Schema.Unknown,
    }),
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
