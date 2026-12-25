import type { Published } from "@repo/data";
import {
  Database,
  Call,
  type Jobs,
  type Module,
  type QueueFailed,
  type Refusal,
  type RuleBroken,
} from "@repo/runtime";
import { calls } from "@repo/runtime/contract";
import { migrate } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";

import { SearchCalls } from "../contract/index.ts";
import { find } from "./finding/find.ts";
import { like } from "./finding/like.ts";
import { fill, fillJob, forget, forgetJob, rebuild, rebuildJob } from "./index/rebuild.ts";
import { openIndex, type SearchIndex } from "./index/search-index.ts";
import { migrations } from "./index/tables.ts";
import { update, updateJob } from "./index/update.ts";
import type { MeaningFailed } from "./meaning/meaning.ts";

const SearchJobs = calls(updateJob, forgetJob, rebuildJob, fillJob);
type Services = Database | SearchIndex | Published | Jobs;

/** Finds what staff have published, by its meaning and by its words. */
export const searchModule: Module<Services> = {
  id: "search",
  // Its tables are in a database of their own.
  migrations: [],
  calls: SearchCalls,
  jobs: SearchJobs,
  prepare: ({ search }) =>
    search
      ? Effect.flatMap(openIndex, ({ passages }) =>
          migrate([{ module: "search", migrations }]).pipe(
            Effect.provideService(Database, passages),
            Effect.orDie,
          ),
        )
      : Effect.void,
  whenLive: (site) => Effect.orDie(rebuild(site)),
  // The queue can still run the Runtime before this one when a release goes live, and a site that
  // was restored from a backup has an empty index.
  schedules: ({ search }) =>
    search
      ? [
          {
            name: rebuildJob._tag,
            job: rebuildJob._tag,
            payload: {},
            cron: "17 * * * *",
            timeZone: "UTC",
          },
        ]
      : [],
};

const inModule = Effect.map(
  Effect.context<Services>(),
  (services) =>
    <Input, Output>(
      run: (
        input: Input,
      ) => Effect.Effect<
        Output,
        Refusal | RuleBroken | SqlError | MeaningFailed | QueueFailed,
        Services | Call
      >,
    ) =>
    (input: Input) =>
      run(input).pipe(
        Effect.catchTags({
          RuleBroken: Effect.die,
          SqlError: Effect.die,
          MeaningFailed: Effect.die,
          QueueFailed: Effect.die,
        }),
        Effect.provideContext(services),
      ),
);

const CallsLayer = SearchCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "search.find": handle(find),
    "search.like": handle(like),
  })),
);

const JobsLayer = SearchJobs.toLayer(
  Effect.map(inModule, (handle) => ({
    "search.update": handle(update),
    "search.forget": handle(({ collection }) => forget(collection)),
    "search.fill": handle(fill),
    "search.rebuild": handle(() =>
      Effect.flatMap(Call, ({ release }) => rebuild(release.definition)),
    ),
  })),
);

/** Needs `SearchIndex` and `Published`. Give `followChanges` to the data module as well. */
export const searchLayer = Layer.mergeAll(CallsLayer, JobsLayer);
