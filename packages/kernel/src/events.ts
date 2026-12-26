import { type SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import { checkTexts, type Said, textsOfVisitors } from "@repo/definition/texts";
import { handlerName, ownerOf } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { runHandler } from "@repo/module/host";
import {
  defineModule,
  doing,
  Jobs,
  type Module,
  Refusal,
  type Schedule,
  Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { workflows } from "./calls/from-site.ts";
import { forStaff } from "./texts/staff/index.ts";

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

const failed = Effect.fnUntraced(function* ({
  workflow,
  id,
  from,
  error,
  refusal,
}: InputOf<typeof workflows, "failed">) {
  const { extension, name } = ownerOf(workflow);
  const wasNotAllowed = ["not_allowed", "second_step"].includes(refusal?.code ?? "");
  yield* (yield* Jobs).giveUp(
    runHandler,
    { handler: handlerName("workflow", name, extension), input: { id, from } },
    {
      key: id,
      error,
      says: refusal && (wasNotAllowed ? toldToThem(refusal.says) : refusal.says),
      canRunAgain: !wasNotAllowed,
    },
  );
});

export const siteModule: Module<Jobs | Site> = {
  id: "site",
  migrations: [],
  operations: defineModule(workflows, { migrations: [], handlers: { failed } }).operations,
  // The site's own code, as jobs. A handler that fails runs again.
  work: [
    doing(runHandler, ({ handler, input }) =>
      Effect.orDie(Effect.flatMap(Site, (site) => Effect.asVoid(site.run(handler, input)))),
    ),
  ],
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
