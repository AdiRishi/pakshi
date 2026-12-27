import { handlerName, type Json } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { jobId, runHandler } from "@repo/module/host";
import { Database, hash, Jobs, tellSoon } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { webhooks } from "../calls/from-site.ts";

const remembered = 30 * 24 * 3_600_000;

export const received = Effect.fnUntraced(function* ({
  webhook,
  id,
  body,
  headers,
  wrong,
}: InputOf<typeof webhooks, "received">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const eventId = yield* hash(webhook, id);
  const key = jobId(runHandler, eventId);
  yield* sql`DELETE FROM pakshi_incoming WHERE received_at < ${now - remembered}
    AND NOT EXISTS (SELECT 1 FROM pakshi_jobs WHERE id = job_id)
    AND NOT EXISTS (SELECT 1 FROM pakshi_jobs_failed WHERE id = job_id)`;
  const known = yield* sql`SELECT 1 FROM pakshi_incoming WHERE job_id = ${key}
    UNION ALL SELECT 1 FROM pakshi_jobs_failed WHERE id = ${key} AND status = 'unconfirmed'`;
  if (known.length) return;
  const jobs = yield* Jobs;
  const payload = {
    handler: handlerName("webhook", webhook),
    input: { body, headers, eventId },
  };
  if (wrong !== null) {
    const reason = { key: eventId, error: wrong, says: wrong, canRunAgain: true };
    yield* jobs.giveUp(runHandler, payload, reason);
    return yield* tellSoon;
  }
  yield* sql`INSERT INTO pakshi_incoming (job_id, received_at) VALUES (${key}, ${now})`;
  yield* jobs.forgetFailure(runHandler, { key: eventId });
  yield* yield* jobs.save(runHandler, payload, { key: eventId });
});

const prefix = handlerName("webhook", "");
const isWebhook = Schema.is(
  Schema.Struct({
    handler: Schema.String.check(Schema.isStartingWith(prefix)),
    input: Schema.Json,
  }),
);

export const webhookCheck = Effect.fnUntraced(function* (id: string, payload: Json) {
  if (!isWebhook(payload)) return;
  const { sql } = yield* Database;
  if ((yield* sql`SELECT 1 FROM pakshi_incoming WHERE job_id = ${id}`).length) return;
  return {
    input: payload.input,
    handler: handlerName("webhookCheck", payload.handler.slice(prefix.length)),
  };
});

// A corrected delivery or erasure can supersede the retry while the site checks the old input.
export const acceptRetry = Effect.fnUntraced(function* (current: Statement<object>) {
  const { sql } = yield* Database;
  const accepted = yield* sql`INSERT INTO pakshi_incoming (job_id, received_at)
    SELECT id, ${yield* Clock.currentTimeMillis} FROM pakshi_jobs WHERE ${current} RETURNING job_id`;
  return accepted.length > 0;
}, Effect.orDie);
