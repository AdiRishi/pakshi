import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { jobId } from "@repo/module/host";
import { Database, hash, isOneOf, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { PreparedDraft } from "../changing/draw.ts";
import { EmailDestination } from "../delivery/source.ts";
import { approvedBatchSize, Email } from "../email.ts";

export const dispatchJob = job("email.dispatch", {
  communication: Schema.String,
  draft: PreparedDraft,
  batch: Schema.Int,
});
export const approvalPictures = "pakshi/email-approval";

const readCommunications = rowsOf(Schema.Struct({ communication: Schema.String }));
const readBatch = rowsOf(
  Schema.Struct({ destinations: Schema.fromJsonString(Schema.Array(EmailDestination)) }),
);

const receiptKey = (comparison: string) => hash("email.approval", comparison);

/** Look up a lost reply before repeating the selection or opening a draft that may be gone. */
export const acceptedCommunication = Effect.fnUntraced(function* (comparison: string) {
  const { sql } = yield* Database;
  const [receipt] = yield* readCommunications(
    sql`SELECT communication FROM email_once WHERE key = ${yield* receiptKey(comparison)}`,
  );
  return receipt?.communication ?? null;
}, Effect.orDie);

const saveDispatch = Effect.fnUntraced(function* (payload: typeof dispatchJob.payloadSchema.Type) {
  const jobs = yield* Jobs;
  yield* yield* jobs.save(dispatchJob, payload, { key: payload.communication });
});

/** Run inside the final authority check with the complete, reviewed set of destinations. */
export const acceptApproved = Effect.fn("email.acceptApproved")(
  function* ({
    comparison,
    draft,
    destinations,
  }: {
    readonly comparison: string;
    readonly draft: typeof PreparedDraft.Type;
    readonly destinations: readonly EmailDestination[];
  }) {
    const accepted = yield* acceptedCommunication(comparison);
    if (accepted) return accepted;
    const { sql } = yield* Database;
    const communication = crypto.randomUUID();
    yield* sql`INSERT INTO email_once (key, communication)
      VALUES (${yield* receiptKey(comparison)}, ${communication})`;
    if (!destinations.length) return communication;

    const files = yield* Files;
    yield* Effect.all(
      files.use({ collection: approvalPictures, id: communication }, draft.pictures),
    );
    for (const [batch, group] of Arr.chunksOf(destinations, approvedBatchSize).entries())
      yield* sql`INSERT INTO email_batches (communication, batch, destinations)
        VALUES (${communication}, ${batch}, ${JSON.stringify(group)})`;
    yield* saveDispatch({ communication, draft, batch: 0 });
    return communication;
  },
  transaction,
  Effect.orDie,
);

export const dispatch = Effect.fn("email.dispatch")(function* ({
  communication,
  draft,
  batch,
}: typeof dispatchJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  // Only the attempt that consumes this batch can replace the job with its successor.
  const [pending] = yield* readBatch(sql`DELETE FROM email_batches
    WHERE communication = ${communication} AND batch = ${batch} RETURNING destinations`);
  if (!pending) return;
  yield* (yield* Email).queueApproved({ communication, draft, destinations: pending.destinations });
  const next = batch + 1;
  const remaining = yield* sql`SELECT 1 FROM email_batches
    WHERE communication = ${communication} AND batch = ${next}`;
  if (remaining.length) yield* saveDispatch({ communication, draft, batch: next });
  else yield* (yield* Files).forget(approvalPictures, [communication]);
}, transaction);

/** A dismissed or expired failure has no job left to consume its destinations. */
export const forgetAbandoned = Effect.fnUntraced(function* (limit: number) {
  const { sql } = yield* Database;
  const key = sql`${jobId(dispatchJob, "")} || communication`;
  const abandoned = yield* readCommunications(sql`SELECT DISTINCT communication FROM email_batches
    WHERE NOT EXISTS (SELECT 1 FROM pakshi_jobs WHERE id = ${key})
      AND NOT EXISTS (SELECT 1 FROM pakshi_jobs_failed WHERE id = ${key})
    LIMIT ${limit}`);
  if (abandoned.length) {
    const ids = abandoned.map(({ communication }) => communication);
    yield* sql`DELETE FROM email_batches WHERE ${isOneOf(sql, "communication", ids)}`;
    yield* (yield* Files).forget(approvalPictures, ids);
  }
  return abandoned;
}, transaction);
