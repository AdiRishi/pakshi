import { published } from "@repo/data/contract";
import { answerTo, defineModule, doing, Jobs, nightly } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { search } from "./contract/index.ts";
import { find } from "./finding/find.ts";
import { like } from "./finding/like.ts";
import { followChanges } from "./indexing/follow.ts";
import { indexTables, migrations } from "./indexing/tables.ts";
import { work, workJob } from "./indexing/work.ts";

/** Finds what staff have published, by its meaning and by its words. */
export const searchModule = defineModule(search, {
  migrations,
  // A restored site starts with an empty index of its own, so everything is looked at again.
  backup: {
    without: indexTables,
    afterwards: [
      "DELETE FROM pakshi_search_made_for",
      "UPDATE this_index SET id = lower(hex(randomblob(16)))",
    ],
  },
  handlers: { find, like },
  jobs: [doing(workJob, () => Effect.catchTag(work(), "MeaningFailed", Effect.die))],
  answers: [answerTo(published, "changed", followChanges)],
  whenLive: ({ search: searched }) =>
    searched ? Effect.orDie(Jobs.use(({ send }) => send(workJob, {}))) : Effect.void,
  // For what a job left behind when it was given up. It costs a few small queries if there is nothing.
  // A site that no longer has a search needs it as well, until its index is empty.
  schedules: (site) => [nightly(workJob, site)],
});
