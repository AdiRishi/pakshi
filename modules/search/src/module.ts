import type { Published } from "@repo/data";
import { calls } from "@repo/module/contract";
import { migrate } from "@repo/module/host";
import { Database, inModule, Jobs, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SearchCalls } from "./contract/index.ts";
import { find } from "./finding/find.ts";
import { like } from "./finding/like.ts";
import { openIndex, type SearchIndex } from "./indexing/search-index.ts";
import { indexMigrations, siteMigrations } from "./indexing/tables.ts";
import { work, workJob } from "./indexing/work.ts";

const SearchJobs = calls(workJob);
type Services = Database | SearchIndex | Published | Jobs;

/** Finds what staff have published, by its meaning and by its words. */
export const searchModule: Module<Services> = {
  id: "search",
  migrations: siteMigrations,
  // The index still has what the older records don't, so everything is looked at again.
  backup: { afterwards: ["DELETE FROM pakshi_search_made_for"] },
  calls: SearchCalls,
  jobs: SearchJobs,
  prepare: ({ search }) =>
    search
      ? Effect.flatMap(openIndex, ({ passages }) =>
          migrate([{ module: "search", migrations: indexMigrations }]).pipe(
            Effect.provideService(Database, passages),
            Effect.orDie,
          ),
        )
      : Effect.void,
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

/** Needs `SearchIndex` and `Published`. Give `followChanges` to the data module as well. */
export const searchLayer = Layer.mergeAll(CallsLayer, JobsLayer);
