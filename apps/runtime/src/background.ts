import { type Json } from "@repo/definition/wire";
import { deliver, tick } from "@repo/kernel";
import { dispatcherOf, type JobMessage } from "@repo/module/host";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { calling } from "./calling.ts";
import { modules, whenLive } from "./modules.ts";

const jobs = dispatcherOf(
  modules.flatMap(({ jobs }) => jobs ?? []),
  modules.flatMap(({ work }) => work ?? []),
);
const run = (name: string, payload: Json) =>
  name === whenLive.job ? whenLive.run(payload) : jobs.run(name, payload);

/** One job from a queue, for the live release. `false` asks the queue to bring it again. */
export const runJob = (message: JobMessage, attempts: number, dead: boolean) =>
  calling({ actor: "business", run: message.id }, deliver({ message, attempts, dead }, run)).pipe(
    // One job's failure must not make the queue repeat the others.
    Effect.catchCause((cause) => Effect.as(Effect.logError("A job could not run", cause), false)),
  );

/** Every minute. Before the first release is live there is nothing to do. */
export const runClock = calling(
  { actor: "business" },
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    yield* tick(modules.flatMap(({ schedules }) => schedules?.(definition) ?? []));
  }),
).pipe(Effect.catchTag("Refusal", ({ message }) => Effect.logDebug(message)));
