import type { Published } from "@repo/data";
import { published } from "@repo/data/contract";
import { calls } from "@repo/module/contract";
import { answerTo, Database, inModule, Jobs, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SearchCalls } from "./contract/index.ts";
import { find } from "./finding/find.ts";
import { like } from "./finding/like.ts";
import { followChanges } from "./indexing/follow.ts";
import type { SearchIndex } from "./indexing/search-index.ts";
import { indexTables, migrations } from "./indexing/tables.ts";
import { work, workJob } from "./indexing/work.ts";

const SearchJobs = calls(workJob);
type Services = Database | SearchIndex | Published | Jobs;

/** Finds what staff have published, by its meaning and by its words. */
export const searchModule: Module<Services> = {
  id: "search",
  migrations,
  // A restored site starts with an empty index of its own, so everything is looked at again.
  backup: {
    without: indexTables,
    afterwards: [
      "DELETE FROM pakshi_search_made_for",
      "UPDATE this_index SET id = lower(hex(randomblob(16)))",
    ],
  },
  calls: SearchCalls,
  jobs: SearchJobs,
  answers: [answerTo(published, "changed", followChanges)],
  whenLive: ({ search }) =>
    search ? Effect.orDie(Jobs.use(({ send }) => send(workJob, {}))) : Effect.void,
  // For what a job left behind when the queue gave it up. It costs a few small queries if there is
  // nothing. A site that no longer has a search needs it once a day, until its index is empty.
  schedules: ({ search }) => [
    {
      name: workJob._tag,
      job: workJob._tag,
      payload: {},
      cron: search ? "17 * * * *" : "17 4 * * *",
      timeZone: "UTC",
    },
  ],
};

const CallsLayer = SearchCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "search.find": handle(find),
    "search.like": handle(like),
  })),
);

const JobsLayer = SearchJobs.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "search.work": handle(() => Effect.catchTag(work(), "MeaningFailed", Effect.die)),
  })),
);

/** Needs `SearchIndex` and `Published`. */
export const searchLayer = Layer.mergeAll(CallsLayer, JobsLayer);
