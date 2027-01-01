import { day, minute } from "@repo/definition/time";
import type { InputOf } from "@repo/module/contract";
import { jobId } from "@repo/module/host";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DeliveryCount, DeliveryRecord, type email } from "../contract/index.ts";
import { dispatchJob } from "../sending/dispatch.ts";

/** How far back staff can look. A delivery stays longer while its job can still run. */
export const remember = 31 * day;

export const providerTimeout = minute;

const records = rowsOf(Schema.Struct({ ...DeliveryRecord.fields, test: Schema.BooleanFromBit }));
const counts = rowsOf(DeliveryCount);

const outcomes = Effect.fnUntraced(function* ({
  id,
  communication,
  problems,
  tests,
  before,
}: InputOf<typeof email, "history">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const filters = [sql`d.queued_at >= ${now - remember}`];
  if (id !== undefined) filters.push(sql`d.template = ${id}`);
  if (communication !== undefined) filters.push(sql`d.communication = ${communication}`);
  if (tests) filters.push(sql`d.test = 1`);
  if (before)
    filters.push(sql`(d.queued_at, d.sequence) < (${before.queuedAt}, ${before.sequence})`);
  const selected = sql`SELECT d.id, d.communication, d.sequence, d.template, d.language, d.test,
    d.queued_at AS queuedAt, CASE WHEN d.skipped_at IS NULL THEN a.trouble END AS trouble,
    coalesce(d.skipped_at, a.updated_at, d.queued_at) AS updatedAt,
    CASE WHEN d.skipped_at IS NOT NULL THEN 'skipped'
      WHEN a.state = 'sending' THEN iif(a.updated_at <= ${now - providerTimeout}, 'uncertain', 'queued')
      WHEN a.state IN ('captured', 'accepted', 'refused', 'uncertain') THEN a.state
      WHEN j.id IS NULL THEN 'failed'
      ELSE coalesce(a.state, 'queued') END AS state
    FROM email_deliveries d
    LEFT JOIN email_attempts a ON a.number = (SELECT max(number) FROM email_attempts WHERE delivery = d.id)
    LEFT JOIN pakshi_jobs j ON j.id = d.job
    WHERE ${sql.and(filters)}`;
  return sql`FROM (${selected}) o ${problems ? sql`WHERE o.state IN ('refused', 'failed', 'uncertain')` : sql``}`;
});

export const history = Effect.fn("email.history")(function* (
  input: InputOf<typeof email, "history">,
) {
  const { sql } = yield* Database;
  return yield* records(sql`SELECT o.*,
    (SELECT count(*) FROM email_attempts WHERE delivery = o.id) AS attempts
    ${yield* outcomes(input)} ORDER BY o.queuedAt DESC, o.sequence DESC LIMIT 100`);
}, Effect.orDie);

export const summary = Effect.fn("email.summary")(function* (
  input: InputOf<typeof email, "summary">,
) {
  const { sql } = yield* Database;
  const selected = sql`SELECT o.state, count(*) AS count ${yield* outcomes(input)} GROUP BY o.state`;
  if (input.tests || input.id !== undefined)
    return yield* counts(sql`${selected} ORDER BY o.state`);
  const batch =
    input.communication === undefined ? sql`` : sql`WHERE communication = ${input.communication}`;
  // Dispatch replaces each batch with individual deliveries in one transaction.
  return yield* counts(sql`SELECT state, sum(count) AS count FROM (
    ${selected} UNION ALL SELECT iif(j.id IS NULL, 'failed', 'queued'), json_array_length(b.destinations)
    FROM email_batches b LEFT JOIN pakshi_jobs j ON j.id = ${jobId(dispatchJob, "")} || b.communication ${batch}
  ) ${input.problems ? sql`WHERE state <> 'queued'` : sql``}
    GROUP BY state HAVING sum(count) > 0 ORDER BY state`);
}, Effect.orDie);
