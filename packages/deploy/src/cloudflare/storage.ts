import * as R2 from "@distilled.cloud/cloudflare/r2";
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
      operation: R2.getBucket({ accountId: id, bucketName: name }),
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
    operation: R2.createBucket({ accountId: id, name }),
    answer: Schema.Struct({ name: Schema.String }),
  });
  yield* ensure(
    Effect.map(create, (created) => created.name),
    findBucket(name),
    10004,
  );
});

const filePermission = "Workers R2 Storage: Edit";
/** Puts an empty file into a bucket. */
export const leaveFile = Effect.fn("leaveFile")(function* (bucket: string, key: string) {
  const { id } = yield* Account;
  yield* call({
    doing: `write into the bucket ${bucket}`,
    permission: filePermission,
    operation: R2.putObject({
      accountId: id,
      bucketName: bucket,
      objectName: key,
      body: new Uint8Array(),
    }),
    answer: Schema.Unknown,
  });
});

/** The keys in a bucket that start with `prefix`, at most a thousand. */
export const listFileKeys = Effect.fn("listFileKeys")(function* (bucket: string, prefix: string) {
  const { id } = yield* Account;
  const found = yield* call({
    doing: `look into the bucket ${bucket}`,
    permission: filePermission,
    operation: Effect.map(
      R2.listObjects({ accountId: id, bucketName: bucket, prefix, perPage: 1000 }),
      (page) => page.result,
    ),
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
      operation: R2.deleteObject({ accountId: id, bucketName: bucket, objectName: key }),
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
  const started = yield* call({
    doing,
    permission,
    operation: R2.createBucketJob({
      accountId: id,
      bucketName: bucket,
      jobType: "prefixDelete",
      prefix,
    }),
    answer: Job,
  });
  if (started.status === "COMPLETED") return true;
  const { status } = yield* call({
    doing,
    permission,
    operation: R2.getBucketJob({ accountId: id, bucketName: bucket, jobId: started.id }),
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
      operation: R2.deleteBucket({ accountId: id, bucketName: name }),
      answer: Schema.Unknown,
    }),
  );
  return true;
});
