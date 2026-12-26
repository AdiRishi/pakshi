import { type SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import { checkTexts, type Said, textsOfVisitors } from "@repo/definition/texts";
import { handlerName, ownerOf } from "@repo/definition/wire";
import { calls } from "@repo/module/contract";
import { runHandler } from "@repo/module/host";
import { Jobs, type Module, Refusal, type Schedule, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SiteCalls } from "./calls/from-site.ts";
import { forStaff } from "./texts/staff/index.ts";

/** The site's own code, as jobs. A handler that fails runs again. */
const SiteJobs = calls(runHandler);

/** Whoever reads it may be somebody else than the person whom it was for. */
const toldToThem = (why: Said) => forStaff.said("job.refused", { why });

const schedulesOf = ({ timeZone, handlers }: SiteDefinition) =>
  handlers.jobs.map(({ name: listed, cron }): Schedule => {
    const { extension, name } = ownerOf(listed);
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
    needs: "settings.edit",
    title: forStaff.said("job.site"),
    advice: forStaff.said("job.siteAdvice"),
  }),
  /** The first of all modules, so the others can trust what a definition says. */
  prepare: (site) => {
    const problems = [...checkDefinition(site), ...checkTexts(site, textsOfVisitors())];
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
          const { extension, name } = ownerOf(workflow);
          const wasNotAllowed = ["not_allowed", "second_step"].includes(refusal?.code ?? "");
          yield* jobs
            .giveUp(
              runHandler,
              { handler: handlerName("workflow", name, extension), input: { id, from } },
              {
                key: id,
                error,
                says: refusal && (wasNotAllowed ? toldToThem(refusal.says) : refusal.says),
                canRunAgain: !wasNotAllowed,
              },
            )
            .pipe(Effect.orDie);
        }),
      };
    }),
  ),
);
