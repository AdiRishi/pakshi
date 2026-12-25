import { handlerName, type SiteDefinition } from "@repo/definition";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "./calls/call.ts";
import { call, calls } from "./calls/contract.ts";
import { Jobs } from "./jobs/jobs.ts";
import { nextRun, type Schedule } from "./jobs/schedules.ts";
import type { Module } from "./module.ts";
import { Refusal } from "./refusal.ts";
import { Site } from "./site.ts";

const runHandler = call("site.run", {
  input: { handler: Schema.String, input: Schema.Json },
  output: Schema.Void,
});
/** The site's own code, as jobs. A handler that fails runs again. */
export const SiteJobs = calls(runHandler);

/** What the site tells about its own work. */
export const SiteCalls = calls(
  /** A run on Cloudflare Workflows ended because of an error. Staff can start it again. */
  call("workflows.failed", {
    input: {
      /** As the definition lists it. */
      workflow: Schema.String,
      id: Schema.String,
      /** The step to go on with. The site gets it back as it is. */
      from: Schema.NullOr(Schema.Struct({ name: Schema.String, count: Schema.Int })),
      error: Schema.String,
    },
    output: Schema.Void,
  }),
);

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
>()("@repo/runtime/Events") {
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
          const listed = extension === null ? event : `${extension}|${event}`;
          if (!release.definition.handlers.events.includes(listed)) return [];
          return [
            yield* jobs.save(
              runHandler,
              {
                handler: handlerName("event", event, extension),
                input: { ...payload, eventId },
              },
              { key: eventId },
            ),
          ];
        }),
      });
    }),
  );
}

const separate = (listed: string) => {
  const [first = "", second] = listed.split("|");
  return second === undefined
    ? { extension: null, name: first }
    : { extension: first, name: second };
};

const schedulesOf = ({ timeZone, handlers }: SiteDefinition) =>
  handlers.jobs.map(({ name: listed, cron }): Schedule => {
    const { extension, name } = separate(listed);
    return {
      name: `site.${listed}`,
      job: runHandler._tag,
      payload: { handler: handlerName("job", name, extension), input: {} },
      cron,
      timeZone,
    };
  });

export const siteModule: Module = {
  id: "site",
  migrations: [],
  calls: SiteCalls,
  jobs: SiteJobs,
  explainJob: () => ({
    area: "records",
    title: "Something that the site does by itself failed",
    advice: "If it stays here, tell whoever built the site.",
  }),
  prepare: (site) =>
    Effect.forEach(
      schedulesOf(site),
      (schedule) =>
        nextRun(schedule, 0).pipe(
          Effect.mapError(
            ({ code, message, fix = "" }) =>
              new Refusal({
                code,
                message: `The job "${schedule.name.slice(5)}": ${message}`,
                fix,
              }),
          ),
        ),
      { discard: true },
    ),
  schedules: schedulesOf,
};

export const SiteLayer = Layer.mergeAll(
  SiteJobs.toLayer(
    Effect.gen(function* () {
      const site = yield* Site;
      return {
        "site.run": ({ handler, input }) => Effect.orDie(Effect.asVoid(site.run(handler, input))),
      };
    }),
  ),
  SiteCalls.toLayer(
    Effect.gen(function* () {
      const jobs = yield* Jobs;
      return {
        "workflows.failed": Effect.fnUntraced(function* ({ workflow, id, from, error }) {
          const { extension, name } = separate(workflow);
          yield* jobs
            .giveUp(
              runHandler,
              { handler: handlerName("workflow", name, extension), input: { id, from } },
              { key: id, error },
            )
            .pipe(Effect.orDie);
        }),
      };
    }),
  ),
);
