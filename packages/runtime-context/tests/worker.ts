import {
  Database,
  defineJob,
  defineModule,
  handleJob,
  JobRefused,
  Jobs,
  operation,
  type Json,
} from "@pakshi/runtime";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { consumeJobs, openRelease, type JobMessage, type JobQueue } from "../src/index.ts";

interface Bindings {
  readonly DB: D1Database;
  readonly FILES: R2Bucket;
  readonly LIMITER: RateLimit;
  readonly IMAGES: ImagesBinding;
  readonly JOBS: JobQueue;
}

const Tidy = defineJob("tidy", Schema.Null);
const Notify = defineJob("notify", Schema.Struct({ order: Schema.String, failures: Schema.Int }));
const Weigh = defineJob("weigh", Schema.Struct({ order: Schema.String, failures: Schema.Int }));
const place = Schema.Struct({ order: Schema.String, failures: Schema.Int });

/** Saves an order and tells the kitchen about it in a job. */
export const kitchen = defineModule({
  name: "kitchen",
  options: Schema.Struct({
    closing: Schema.NullOr(Schema.String),
    closesInPreviews: Schema.Boolean,
  }),
  migrations: [
    [
      "CREATE TABLE kitchen_orders (id TEXT PRIMARY KEY, tidied TEXT) STRICT",
      "CREATE TABLE kitchen_attempts (job TEXT, attempt INTEGER, note TEXT) STRICT",
    ],
  ],
  make: Effect.fnUntraced(function* ({ closing, closesInPreviews }) {
    const { db, run, batch } = yield* Database;
    const jobs = yield* Jobs;
    const attempts = (id: string, attempt: number, note: string) =>
      run(db.run(sql`INSERT INTO kitchen_attempts VALUES (${id}, ${attempt}, ${note})`));
    return {
      site: {
        order: operation(
          place,
          Schema.Null,
          Effect.fnUntraced(function* (input) {
            const notify = yield* jobs.save(Notify, input);
            yield* batch([
              db.run(sql`INSERT INTO kitchen_orders (id) VALUES (${input.order})`),
              notify,
              yield* jobs.save(Tidy, null),
            ]);
            return null;
          }),
        ),
        prepare: operation(
          Schema.Struct({
            order: Schema.String,
            at: Schema.optionalKey(Schema.DateFromString),
            key: Schema.optionalKey(Schema.String),
          }),
          Schema.Null,
          Effect.fnUntraced(function* ({ order, ...options }) {
            yield* batch([yield* jobs.save(Notify, { order, failures: 0 }, options)]);
            return null;
          }),
        ),
        weigh: operation(place, Schema.Null, (input) => Effect.as(jobs.send(Weigh, input), null)),
        again: operation(Schema.String, Schema.Boolean, (id) =>
          jobs.retry(id, Weigh, { order: "flour", failures: 0 }),
        ),
        ping: operation(place, Schema.Null, (input) => Effect.as(jobs.send(Notify, input), null)),
      },
      jobs: [
        handleJob(Tidy, ({ payload }) =>
          run(db.run(sql`UPDATE kitchen_orders SET tidied = ${String(payload)}`)),
        ),
        handleJob(
          Weigh,
          Effect.fnUntraced(function* ({ id, attempt, payload: { order, failures } }) {
            yield* attempts(id, attempt, order);
            const message = `Cannot weigh ${order}.`;
            if (failures === 0) return;
            return yield* failures < 0
              ? new JobRefused({ message })
              : Effect.fail(new Error(message));
          }),
          ({ id, error, payload }) => attempts(id, 0, `${payload.order}: ${error}`),
        ),
        handleJob(
          Notify,
          Effect.fnUntraced(function* ({ id, attempt, payload }) {
            yield* attempts(id, attempt, payload.order);
            if (attempt <= payload.failures)
              return yield* Effect.fail(new Error(`The printer is out of paper (${attempt}).`));
          }),
        ),
      ],
      schedules:
        closing === null
          ? []
          : [
              {
                name: "close",
                cron: closing,
                timeZone: "Europe/London",
                runInPreviews: closesInPreviews,
                run: ({ id, attempt, scheduledAt, manual }) =>
                  attempts(
                    id,
                    attempt,
                    `${scheduledAt.toISOString()} ${manual ? "by hand" : "on time"}`,
                  ),
              },
            ],
    };
  }),
});

interface Settings {
  readonly preview?: boolean;
  /** When the kitchen closes each day, or null if this release has no schedule. */
  readonly closing?: string | null;
  readonly closesInPreviews?: boolean;
}

export function openKitchen(
  env: Bindings,
  { preview = false, closing = "0 22 * * *", closesInPreviews = false }: Settings = {},
) {
  return Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: env.JOBS,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      secrets: {},
      environment: {
        id: "kitchen",
        siteOrigin: "https://kitchen.example",
        publicUrl: "https://staff.example/",
        mode: "live",
        preview,
        release: null,
      },
      site: { handlers: ["event:order.placed"], schedules: [] },
      modules: [{ module: kitchen, options: { closing, closesInPreviews } }],
    }),
  );
}

/** Cloudflare's queue, without the wait before it offers a failed message again. */
function withoutDelays({ queue, metadata, messages }: MessageBatch<JobMessage>) {
  return {
    queue,
    metadata,
    messages: messages.map((message) => ({
      id: message.id,
      timestamp: message.timestamp,
      body: message.body,
      attempts: message.attempts,
      ack: () => message.ack(),
      retry: () => message.retry({ delaySeconds: 0 }),
    })),
    ackAll() {},
    retryAll() {},
  } satisfies MessageBatch<JobMessage>;
}

export default {
  async queue(batch: MessageBatch<JobMessage>, env: Bindings, context: ExecutionContext) {
    const release = await openKitchen(env);
    const callSite = async (_handler: string, input: Json) => input;
    await consumeJobs(withoutDelays(batch), (job) =>
      Effect.runPromise(
        release.deliver(job, { waitUntil: (work) => context.waitUntil(work), callSite }),
      ),
    );
  },
};
