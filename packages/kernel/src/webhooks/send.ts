import { handlerName } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { saveOutgoing, sendJob } from "@repo/module/host";
import {
  Call,
  Database,
  hash,
  Jobs,
  Refusal,
  rowsOf,
  Site,
  tellSoon,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { webhooks } from "../calls/from-site.ts";

const minute = 60_000;
const hour = 60 * minute;
/** The pauses after each try, as Standard Webhooks asks. Together they are three days. */
const pauses = [
  minute,
  5 * minute,
  30 * minute,
  2 * hour,
  5 * hour,
  10 * hour,
  14 * hour,
  20 * hour,
  20 * hour,
] as const;
const longestPause = 24 * hour;
/** The status with which a service says that it wants no more. */
const gone = 410;

/** What the site's own code sends. Every site has its services by the names in its definition. */
export const sendOwn = Effect.fnUntraced(function* ({
  webhook,
  body,
  once,
}: InputOf<typeof webhooks, "send">) {
  const { release, run } = yield* Call;
  if (!release.definition.webhooks?.[webhook])
    return yield* new Refusal({
      code: "invalid",
      message: `There is no webhook "${webhook}" in this site.`,
      fix: "Add it to webhooks in defineSite.",
    });
  // A handler that failed runs again, and the service must be able to tell that it knows this one.
  const id = run === null ? crypto.randomUUID() : yield* hash(run, webhook, JSON.stringify(body));
  const saving = yield* saveOutgoing({ id, webhook, event: null, data: body });
  // `once` isn't used up while nothing can be sent.
  if (!saving.length) return;
  const { sql } = yield* Database;
  if (once !== null) {
    const key = yield* hash(webhook, once);
    const first = yield* sql`INSERT INTO pakshi_outgoing_once (key) VALUES (${key})
      ON CONFLICT DO NOTHING RETURNING key`;
    if (!first.length) return;
  }
  yield* Effect.all(saving, { discard: true });
});

const Waiting = Schema.Struct({
  revision: Schema.Int,
  webhook: Schema.String,
  event: Schema.NullOr(Schema.String),
  data: Schema.fromJsonString(Schema.Json),
  tries: Schema.Int,
  made_at: Schema.Int,
  address: Schema.String,
});
const readWaiting = rowsOf(Waiting);
const Outcome = Schema.Struct({
  /** `null` if nobody answered. */
  status: Schema.NullOr(Schema.Int),
  answer: Schema.String,
  /** Why nobody answered, or `null`. */
  problem: Schema.NullOr(Schema.String),
  /** How many seconds the service wants to be left alone. */
  after: Schema.NullOr(Schema.Int),
});
const readOutcome = Schema.decodeUnknownEffect(Outcome);

const beginAttempt = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [message] =
    yield* readWaiting(sql`SELECT m.webhook, m.event, m.data, m.tries, m.made_at, r.address, r.revision
    FROM pakshi_outgoing m JOIN pakshi_receivers r ON r.name = m.webhook
    WHERE m.id = ${id} AND m.state = 'waiting' AND r.address IS NOT NULL AND r.is_off = 0`);
  if (!message) return;
  const attemptId = crypto.randomUUID();
  yield* sql`UPDATE pakshi_outgoing SET attempt_id = ${attemptId}, receiver_revision = ${message.revision}
    WHERE id = ${id}`;
  return { ...message, id, attemptId };
}, transaction);

export const send = Effect.fnUntraced(function* ({ id }: typeof sendJob.payloadSchema.Type) {
  const message = yield* beginAttempt(id);
  if (!message) return;
  const { webhook, event, data, made_at: at, address } = message;
  const asked = (yield* Site).run(handlerName("provider", `webhooks.${webhook}`), {
    id,
    event,
    at,
    data,
    address,
  });
  const outcome = yield* asked.pipe(
    Effect.flatMap(readOutcome),
    Effect.catchTags({
      // Such as a secret that nobody has given a value yet. It is tried like a service that is down.
      SiteFailed: ({ message: why }) =>
        Effect.succeed({ status: null, answer: "", problem: why, after: null }),
      SchemaError: Effect.die,
    }),
  );
  yield* finishAttempt(message, outcome);
});

const finishAttempt = Effect.fnUntraced(function* (
  message: typeof Waiting.Type & { readonly id: string; readonly attemptId: string },
  { status, answer, problem, after }: typeof Outcome.Type,
) {
  const { sql } = yield* Database;
  const { webhook, id, revision, attemptId } = message;
  const now = yield* Clock.currentTimeMillis;
  const tries = message.tries + 1;
  const keep = (change: Statement<object>) =>
    sql`UPDATE pakshi_outgoing SET tries = ${tries}, tried_at = ${now}, status = ${status},
      problem = ${problem}, ${change}
      WHERE id = ${id} AND state = 'waiting' AND attempt_id = ${attemptId} RETURNING id`;
  if (status !== null && status >= 200 && status < 300) {
    yield* keep(sql`state = 'taken', data = NULL, answer = NULL`);
    return;
  }
  const pause = pauses[tries - 1];
  if (status !== gone && pause !== undefined) {
    if (!(yield* keep(sql`answer = ${answer}`)).length) return;
    // Many that failed together don't all come back in the same moment.
    const wait = pause * (1 + (yield* Random.next) / 10);
    const next = Math.max(wait, Math.min((after ?? 0) * 1000, longestPause));
    yield* yield* (yield* Jobs).save(
      sendJob,
      { id, webhook },
      { key: id, at: new Date(now + next) },
    );
    return;
  }
  if (!(yield* keep(sql`state = 'failed', answer = NULL`)).length) return;
  if (status === gone) {
    const disabled = yield* sql`UPDATE pakshi_receivers SET is_off = 1
      WHERE name = ${webhook} AND revision = ${revision} RETURNING name`;
    if (disabled.length)
      yield* sql`UPDATE pakshi_outgoing SET state = 'failed', answer = NULL, tried_at = ${now}
        WHERE webhook = ${webhook} AND state = 'waiting'`;
  }
  yield* tellSoon;
}, transaction);
