import { eventHandlerName, nameWithOwner } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "./calls/call.ts";
import { Jobs } from "./jobs/jobs.ts";
import { job } from "./operations/job.ts";
import { hash } from "./secrets.ts";

export const runHandler = job("site.run", { handler: Schema.String, input: Schema.Json });
export type EventPayload = { readonly [name: string]: Schema.Json };

/** Tells the site's handlers, and those of extensions, that something happened. */
export class Events extends Context.Service<
  Events,
  {
    /**
     * Gives you the statements for the batch that makes it happen. There are none if nobody
     * listens. `extension` is the owner of what it is about, and hears it instead of the site.
     * `eventId` is for an event that can be saved again, so that it stays the same one.
     */
    readonly save: (
      event: string,
      payload: EventPayload,
      extension?: string | null,
      eventId?: string,
    ) => Effect.Effect<readonly Statement<object>[], never, Call>;
  }
>()("@repo/module/Events") {
  static readonly layer = Layer.effect(
    Events,
    Effect.gen(function* () {
      const jobs = yield* Jobs;
      return Events.of({
        save: Effect.fnUntraced(function* (
          event,
          payload,
          extension = null,
          eventId = crypto.randomUUID(),
        ) {
          const { release } = yield* Call;
          const full = nameWithOwner(event, extension);
          // Each is a job of its own, so one that fails runs again alone. Each also has an ID of its own:
          // with a shared one, what one of them sends or charges would count as done for the others.
          return yield* Effect.forEach(
            release.definition.handlers.events.filter((one) => one.event === full),
            Effect.fnUntraced(function* (one) {
              const own = yield* hash(eventId, one.name);
              return yield* jobs.save(
                runHandler,
                { handler: eventHandlerName(one), input: { ...payload, eventId: own } },
                { key: own },
              );
            }),
          );
        }),
      });
    }),
  );
}
