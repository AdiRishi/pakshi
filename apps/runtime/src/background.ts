import type { MessageBatch } from "@cloudflare/workers-types";
import { Call } from "@repo/runtime";
import { deliver, dispatcherOf, retryDelay, tick, type JobMessage } from "@repo/runtime/host";
import * as Effect from "effect/Effect";

import { calling } from "./calling.ts";
import { modules } from "./modules.ts";

const { run } = dispatcherOf(modules.flatMap(({ jobs }) => jobs ?? []));

/** The queue whose name ends like this holds the jobs that another queue gave up on. */
export const deadQueueSuffix = "-dead";

/** One job from a queue, for the live release. `false` asks the queue to bring it again. */
export const runJob = (message: JobMessage, attempts: number, dead: boolean) =>
  calling({ run: message.id }, deliver({ message, attempts, dead }, run)).pipe(
    // One job's failure must not make the queue repeat the others.
    Effect.catchCause((cause) => Effect.as(Effect.logError("A job could not run", cause), false)),
  );

export const runBatch = ({ queue, messages }: MessageBatch<JobMessage>) =>
  Effect.forEach(
    messages,
    Effect.fnUntraced(function* (message) {
      const { body, attempts } = message;
      const finished = yield* runJob(body, attempts, queue.endsWith(deadQueueSuffix));
      if (finished) message.ack();
      else message.retry({ delaySeconds: retryDelay(attempts) });
    }),
    { concurrency: "unbounded", discard: true },
  );

/** Every minute. Before the first release is live there is nothing to do. */
export const runClock = calling(
  {},
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    yield* tick(modules.flatMap(({ schedules }) => schedules?.(definition) ?? []));
  }),
).pipe(Effect.catchTag("Refusal", ({ message }) => Effect.logDebug(message)));
