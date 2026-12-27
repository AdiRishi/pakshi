import { handlerName } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { jobId, runHandler } from "@repo/module/host";
import { Database, hash, Jobs, tellSoon } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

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
  if ((yield* sql`SELECT 1 FROM pakshi_incoming WHERE job_id = ${key}`).length) return;
  const payload = {
    handler: handlerName("webhook", webhook),
    input: { body, headers, eventId },
  };
  if (wrong !== null) {
    const reason = { key: eventId, error: wrong, says: wrong, canRunAgain: true };
    yield* (yield* Jobs).giveUp(runHandler, payload, reason);
    return yield* tellSoon;
  }
  yield* sql`INSERT INTO pakshi_incoming (job_id, received_at) VALUES (${key}, ${now})`;
  yield* yield* (yield* Jobs).save(runHandler, payload, { key: eventId });
});
