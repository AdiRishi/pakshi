import { eventHandlerName, nameWithOwner } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "./calls/call.ts";
import { Database } from "./database/database.ts";
import { rowsOf } from "./database/rows.ts";
import { Jobs } from "./jobs/jobs.ts";
import { job } from "./operations/job.ts";
import { hash } from "./secrets.ts";
import { saveOutgoing } from "./webhooks/outgoing.ts";

export const runHandler = job("site.run", {
  handler: Schema.String,
  input: Schema.Json,
  /**
   * How many handlers in a row have led to this one, each with an event that the one before caused.
   * Missing for the first.
   */
  rounds: Schema.optionalKey(Schema.Int),
});
/** More than that is a handler that sets itself off again. */
export const mostRounds = 10;
const readRounds = rowsOf(Schema.Struct({ rounds: Schema.NullOr(Schema.Int) }));
export type EventPayload = { readonly [name: string]: Schema.Json };

/** An explicit key belongs to one event name or one direct webhook, across all runs. */
export const deliveryIdentity = Effect.fnUntraced(function* (
  kind: "event" | "webhook",
  name: string,
  data: Schema.Json,
  once: string | null,
) {
  if (once !== null) {
    // Different sites can send the same key to a shared receiver.
    return { key: yield* hash(name, once), id: crypto.randomUUID() };
  }
  const { run } = yield* Call;
  if (run === null) return { key: null, id: crypto.randomUUID() };
  // A handler queued before an upgrade must reproduce the same ID when it runs again.
  const id =
    kind === "event"
      ? yield* hash(JSON.stringify([run, name, data]))
      : yield* hash(run, name, JSON.stringify(data));
  return { key: null, id };
});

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
      const database = yield* Database;
      const { sql } = database;
      /** Of the job that asks for this event, if one does. */
      const roundsBefore = Effect.fnUntraced(function* () {
        const { run } = yield* Call;
        if (run === null) return 0;
        const [found] = yield* readRounds(sql`SELECT payload ->> 'rounds' AS rounds
          FROM pakshi_jobs WHERE id = ${run} AND name = ${runHandler._tag}`);
        return found ? (found.rounds ?? 0) + 1 : 0;
      }, Effect.orDie);
      return Events.of({
        save: Effect.fnUntraced(function* (
          event,
          payload,
          extension = null,
          eventId = crypto.randomUUID(),
        ) {
          const { release } = yield* Call;
          const full = nameWithOwner(event, extension);
          const { handlers, webhooks = {} } = release.definition;
          const hearing = handlers.events.filter((one) => one.event === full);
          const services = Object.keys(webhooks).filter((name) =>
            webhooks[name]?.events.includes(full),
          );
          if (!hearing.length && !services.length) return [];
          const forServices = yield* Effect.forEach(
            services,
            Effect.fnUntraced(function* (webhook) {
              const id = yield* hash(eventId, "webhooks", webhook);
              return yield* saveOutgoing({ id, webhook, event, data: payload }).pipe(
                Effect.provideService(Database, database),
                Effect.provideService(Jobs, jobs),
                Effect.orDie,
              );
            }),
          );
          const rounds = yield* roundsBefore();
          // Each is a job of its own, so one that fails runs again alone. Each also has an ID of its own:
          // with a shared one, what one of them sends or charges would count as done for the others.
          const forHandlers = yield* Effect.forEach(
            hearing,
            Effect.fnUntraced(function* (one) {
              const own = yield* hash(eventId, one.name);
              return yield* jobs.save(
                runHandler,
                {
                  handler: eventHandlerName(one),
                  input: { ...payload, eventId: own },
                  ...(rounds > 0 && { rounds }),
                },
                { key: own },
              );
            }),
          );
          return [...forHandlers, ...forServices.flat()];
        }),
      });
    }),
  );
}
