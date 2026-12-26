import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import { Jobs } from "../jobs/jobs.ts";
import { job } from "../operations/job.ts";

/** One try with a message for another service. The kernel does it, and it plans the next one itself. */
export const sendJob = job("webhooks.send", { id: Schema.String });

interface NewMessage {
  readonly id: string;
  /** Its name in `webhooks` of the definition. */
  readonly webhook: string;
  readonly event: string | null;
  readonly data: Json;
}

/**
 * The statements that keep a message for another service, for the transaction that it tells about. There
 * is none while nobody has said where that service is, because nobody would ever send it.
 */
export const saveOutgoing = Effect.fnUntraced(function* ({ id, webhook, event, data }: NewMessage) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  return [
    sql<object>`INSERT INTO pakshi_outgoing (id, webhook, event, data, state, made_at)
      SELECT ${id}, name, ${event}, ${JSON.stringify(data)}, 'waiting', ${now}
      FROM pakshi_receivers WHERE name = ${webhook} AND address IS NOT NULL AND is_off = 0
      ON CONFLICT (id) DO NOTHING`,
    yield* (yield* Jobs).save(sendJob, { id }, { key: id }),
  ];
});
