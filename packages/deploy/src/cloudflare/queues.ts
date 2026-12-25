import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, ensure, orNull } from "./client.ts";

const permission = "Queues: Edit";
const Queue = Schema.Struct({
  queue_id: Schema.String,
  queue_name: Schema.String,
  consumers: Schema.optionalKey(Schema.Array(Schema.Struct({ consumer_id: Schema.String }))),
});
export type Queue = typeof Queue.Type;

export const findQueues = Effect.fn("findQueues")(function* (names: readonly string[]) {
  const { id } = yield* Account;
  const found = yield* call({
    doing: "list the queues",
    permission,
    method: "GET",
    path: `/accounts/${id}/queues`,
    query: { name: names },
    answer: Schema.Array(Queue),
  });
  return new Map(
    found.flatMap((queue) => (names.includes(queue.queue_name) ? [[queue.queue_name, queue]] : [])),
  );
});

export const createQueue = Effect.fn("createQueue")(function* (name: string) {
  const { id } = yield* Account;
  const create = call({
    doing: `create the queue ${name}`,
    permission,
    method: "POST",
    path: `/accounts/${id}/queues`,
    body: { queue_name: name },
    answer: Queue,
  });
  const find = Effect.map(findQueues([name]), (found) => found.get(name) ?? null);
  return yield* ensure(create, find, 11009);
});

export const deleteQueue = Effect.fn("deleteQueue")(function* ({ queue_id, queue_name }: Queue) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the queue ${queue_name}`,
      permission,
      method: "DELETE",
      path: `/accounts/${id}/queues/${queue_id}`,
      answer: Schema.Unknown,
    }),
  );
});

/** Sends what is in a queue to a Worker, which must have a queue handler by now. */
export const consumeQueue = Effect.fn("consumeQueue")(function* (
  { queue_id, queue_name }: Queue,
  worker: string,
  { retries, deadQueue }: { readonly retries: number; readonly deadQueue?: string },
) {
  const { id } = yield* Account;
  const create = call({
    doing: `connect the queue ${queue_name} to ${worker}`,
    permission,
    method: "POST",
    path: `/accounts/${id}/queues/${queue_id}/consumers`,
    body: {
      type: "worker",
      script_name: worker,
      settings: {
        batch_size: 10,
        max_wait_time_ms: 1000,
        max_retries: retries,
        // The Runtime sets its own delay. This one is for a Runtime that stops before it can,
        // which would otherwise use up every retry at once.
        retry_delay: 120,
      },
      ...(deadQueue !== undefined && { dead_letter_queue: deadQueue }),
    },
    answer: Schema.Unknown,
  });
  // Already connected.
  yield* ensure(create, Effect.succeed(true), 11004);
});

/** A Worker can't be deleted before this. */
export const releaseQueue = Effect.fn("releaseQueue")(function* ({
  queue_id,
  queue_name,
  consumers = [],
}: Queue) {
  const { id } = yield* Account;
  yield* Effect.forEach(
    consumers,
    ({ consumer_id }) =>
      orNull(
        call({
          doing: `disconnect the queue ${queue_name}`,
          permission,
          method: "DELETE",
          path: `/accounts/${id}/queues/${queue_id}/consumers/${consumer_id}`,
          answer: Schema.Unknown,
        }),
      ),
    { discard: true },
  );
});
