import { handlerName, type SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "./calls/call.ts";
import { call, calls } from "./calls/contract.ts";
import { SiteCalls } from "./calls/from-site.ts";
import { Jobs } from "./jobs/jobs.ts";
import type { Schedule } from "./jobs/schedules.ts";
import type { Module } from "./module.ts";
import { Refusal } from "./refusal.ts";
import { Site } from "./site.ts";
import type { Words } from "./words.ts";

const runHandler = call("site.run", {
  input: { handler: Schema.String, input: Schema.Json },
  output: Schema.Void,
});
/** The site's own code, as jobs. A handler that fails runs again. */
const SiteJobs = calls(runHandler);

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
>()("@repo/kernel/Events") {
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

/** Whoever reads it may be somebody else than the person whom it was for. */
const toldToThem = ({ en, fr }: Words): Words => ({
  en: `Whoever pressed the button was refused: "${en}"`,
  fr: `La personne qui a appuyé sur le bouton a reçu un refus : « ${fr} »`,
});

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
    title: {
      en: "Something that the site does by itself failed",
      fr: "Quelque chose que le site fait tout seul n'a pas marché",
    },
    advice: {
      en: "If it stays here, tell whoever built the site.",
      fr: "Si cela reste ici, prévenez la personne qui a créé le site.",
    },
  }),
  /** The first of all modules, so the others can trust what a definition says. */
  prepare: (site) => {
    const problems = checkDefinition(site);
    return problems.length
      ? Effect.fail(new Refusal({ code: "invalid", message: problems.join("\n") }))
      : Effect.void;
  },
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
        "workflows.failed": Effect.fnUntraced(function* ({ workflow, id, from, error, refusal }) {
          const { extension, name } = separate(workflow);
          const wasNotAllowed = ["not_allowed", "second_step"].includes(refusal?.code ?? "");
          yield* jobs
            .giveUp(
              runHandler,
              { handler: handlerName("workflow", name, extension), input: { id, from } },
              {
                key: id,
                error,
                words: refusal && (wasNotAllowed ? toldToThem(refusal.words) : refusal.words),
                canRunAgain: !wasNotAllowed,
              },
            )
            .pipe(Effect.orDie);
        }),
      };
    }),
  ),
);
