import { type SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import { handlerName } from "@repo/definition/wire";
import { calls } from "@repo/module/contract";
import { runHandler } from "@repo/module/host";
import { Jobs, type Module, Refusal, type Schedule, Site, type Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SiteCalls } from "./calls/from-site.ts";

/** The site's own code, as jobs. A handler that fails runs again. */
const SiteJobs = calls(runHandler);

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
