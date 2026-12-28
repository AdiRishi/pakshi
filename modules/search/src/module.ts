import { published } from "@repo/data/contract";
import { staffTexts } from "@repo/definition/texts";
import { job } from "@repo/module/contract";
import { answerTo, defineModule, doing, Jobs, nightly } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { search } from "./contract/index.ts";
import { find } from "./finding/find.ts";
import { like } from "./finding/like.ts";
import { followChanges } from "./indexing/follow.ts";
import { audit, auditJob } from "./indexing/sync.ts";
import { indexTables, migrations } from "./indexing/tables.ts";
import { checkIndex, rebuild, work, workJob } from "./indexing/work.ts";

const forStaff = staffTexts("search.staff", {
  en: {
    "did.search.rebuild": "Requested a search index rebuild",
    "job.index": "The search index could not be updated",
  },
  fr: {
    "did.search.rebuild": "A demandé la reconstruction de l’index de recherche",
    "job.index": "La mise à jour de l’index de recherche a échoué",
  },
});

const checkJob = job("search.check", {});

export const searchModule = defineModule(search, {
  installWhen: (site) => !!site.search,
  migrations,
  backup: { without: indexTables },
  handlers: { find, like, rebuild },
  jobs: [
    doing(workJob, () => Effect.catchTag(work(), "SearchFailed", Effect.die)),
    doing(checkJob, checkIndex),
    doing(
      auditJob,
      Effect.fnUntraced(function* (input) {
        if (yield* Effect.catchTag(audit(input), "SearchFailed", Effect.die))
          yield* (yield* Jobs).send(workJob, {});
      }),
    ),
  ],
  explainJob: () => ({ needs: "settings.edit", title: forStaff.said("job.index") }),
  answers: [answerTo(published, "changed", followChanges)],
  whenLive: () => Effect.orDie(checkIndex()),
  schedules: (site) => [nightly(checkJob, site)],
});
