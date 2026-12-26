import { handlerName } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { runHandler } from "@repo/module/host";
import { Database, hash, Jobs, tellSoon } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { webhooks } from "../calls/from-site.ts";

/** No sender tries a message again for so long. */
const remembered = 30 * 24 * 3_600_000;

/** The job is saved together with the name of the message, so a message has one job or none. */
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
  const payload = {
    handler: handlerName("webhook", webhook),
    input: { body, headers, eventId },
  };
  if (wrong !== null) {
    const reason = { key: eventId, error: wrong, says: wrong, canRunAgain: true };
    yield* (yield* Jobs).giveUp(runHandler, payload, reason);
    return yield* tellSoon;
  }
  yield* sql`DELETE FROM pakshi_incoming WHERE at < ${now - remembered}`;
  const first = yield* sql`INSERT INTO pakshi_incoming (id, at) VALUES (${eventId}, ${now})
    ON CONFLICT DO NOTHING RETURNING id`;
  if (!first.length) return;
  yield* yield* (yield* Jobs).save(runHandler, payload, { key: eventId });
});
