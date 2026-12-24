import {
  defineJob,
  handleJob,
  JobRefused,
  type Database,
  type JobHandler,
  type Jobs,
  type Problem,
  type Statement,
} from "@pakshi/runtime";
import type { Channel } from "@repo/forms-contract";
import { and, count, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { deliveries } from "./tables.js";

const Payload = Schema.Struct({ receipt: Schema.String });
const jobs = {
  notification: defineJob("notify", Payload),
  webhook: defineJob("webhook", Payload),
};
const channels = ["notification", "webhook"] as const satisfies readonly Channel[];

/** Tells someone about one submission. `id` stays the same in every attempt. */
type Send = (receipt: string, id: string) => Effect.Effect<void, Error>;

/** Emails and webhooks that follow a submission, each a job with an outcome that staff see. */
export function openDeliveries(
  { db, run }: Database["Service"],
  queue: Jobs["Service"],
  senders: Readonly<Record<Channel, Send | null>>,
) {
  const one = (receipt: string, channel: Channel) =>
    and(eq(deliveries.receipt, receipt), eq(deliveries.channel, channel));

  /** For the batch that saves a submission. `accepted` is false if that batch refused it. */
  const start = Effect.fnUntraced(function* (receipt: string, accepted: SQL) {
    const statements: Statement[] = [];
    for (const channel of channels) {
      if (!senders[channel]) continue;
      statements.push(
        db
          .insert(deliveries)
          .select(sql`SELECT ${receipt}, ${channel}, 'pending', 0, NULL, NULL WHERE ${accepted}`),
        yield* queue.save(jobs[channel], { receipt }),
      );
    }
    return statements;
  });

  const attempted = sql`${deliveries.attempts} + 1`;
  const handler = (channel: Channel): JobHandler =>
    handleJob(
      jobs[channel],
      Effect.fnUntraced(function* ({ id, payload: { receipt } }) {
        const delivery = one(receipt, channel);
        const [found] = yield* run(db.select().from(deliveries).where(delivery));
        // Staff deleted the submission, it was refused, or this job has run before.
        if (!found || found.status === "sent") return;
        const send =
          senders[channel] ??
          (() => Effect.fail(new JobRefused({ message: `This site no longer has a ${channel}.` })));
        yield* Effect.tapError(send(receipt, id), ({ message }) =>
          run(
            db
              .update(deliveries)
              .set({ status: "pending", attempts: attempted, error: message })
              .where(delivery),
          ),
        );
        yield* run(
          db
            .update(deliveries)
            .set({ status: "sent", attempts: attempted, error: null, failedJob: null })
            .where(delivery),
        );
      }),
      ({ id, error, payload: { receipt } }) =>
        Effect.asVoid(
          run(
            db
              .update(deliveries)
              .set({ status: "failed", error, failedJob: id })
              .where(and(one(receipt, channel), ne(deliveries.status, "sent"))),
          ),
        ),
    );

  /** `false` unless the delivery has failed. Only one of two members who ask at once can. */
  const resend = Effect.fnUntraced(function* (receipt: string, channel: Channel) {
    const [found] = yield* run(
      db
        .update(deliveries)
        .set({ status: "pending" })
        .where(and(one(receipt, channel), eq(deliveries.status, "failed")))
        .returning({ failedJob: deliveries.failedJob }),
    );
    if (!found?.failedJob) return false;
    yield* Effect.tapError(queue.retry(found.failedJob, jobs[channel], { receipt }), () =>
      run(
        db
          .update(deliveries)
          .set({ status: "failed" })
          .where(and(one(receipt, channel), eq(deliveries.status, "pending"))),
      ),
    );
    return true;
  });

  const find = Effect.fnUntraced(function* (receipts: readonly string[]) {
    const rows = receipts.length
      ? yield* run(
          db
            .select()
            .from(deliveries)
            .where(inArray(deliveries.receipt, [...receipts])),
        )
      : [];
    return (receipt: string, channel: Channel) => {
      const row = rows.find((entry) => entry.receipt === receipt && entry.channel === channel);
      return row ? { status: row.status, attempts: row.attempts, error: row.error } : null;
    };
  });

  /** Requests that never reached whoever waits for them. */
  const health = Effect.map(
    run(
      db
        .select({ failed: count() })
        .from(deliveries)
        .where(sql`${deliveries.status} = 'failed'`),
    ),
    ([row]): Problem[] =>
      row?.failed
        ? [
            {
              for: "staff",
              message: {
                en: `Notifications or webhooks that failed: ${row.failed}`,
                fr: `Notifications ou webhooks en échec : ${row.failed}`,
              },
              open: "/inbox",
            },
          ]
        : [],
  );

  return {
    start,
    handlers: channels.map(handler),
    resend,
    find,
    ...((senders.notification || senders.webhook) && { health }),
  };
}

export type Deliveries = Pick<ReturnType<typeof openDeliveries>, "start" | "find">;
