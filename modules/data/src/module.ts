import type { Files } from "@repo/files";
import type { Call, Database, Events, Module, Refusal, RuleBroken } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { Accounts } from "./accounts.ts";
import { left } from "./capacity/left.ts";
import { DataCalls } from "./contract/index.ts";
import { publishDue, publishJob } from "./publishing/schedule.ts";
import { get } from "./reading/get.ts";
import { count, list } from "./reading/list.ts";
import { Published } from "./reading/published.ts";
import { Collections } from "./schema/collections.ts";
import { prepare } from "./schema/prepare.ts";
import { dataMigrations } from "./schema/tables.ts";
import { tidy } from "./tidy.ts";
import { Records } from "./writing/records.ts";
import { write } from "./writing/write.ts";

const tidyJob = call("data.tidy", { input: {}, output: Schema.Void });
const DataJobs = calls(publishJob, tidyJob);

/** Content, singles, records and forms: everything in `data` of a site. */
export const dataModule: Module<Database> = {
  id: "data",
  migrations: dataMigrations,
  calls: DataCalls,
  jobs: DataJobs,
  prepare,
  schedules: ({ timeZone }) => [
    { name: "data.tidy", job: tidyJob._tag, payload: {}, cron: "20 3 * * *", timeZone },
  ],
};

type Services = Database | Files | Accounts | Collections | Events;

/**
 * A failure of the database is nothing that a caller can expect, and a broken rule that no write
 * explained is a mistake of ours. The dispatcher logs both.
 */
const inModule = Effect.map(
  Effect.context<Services>(),
  (services) =>
    <Input, Output>(
      run: (
        input: Input,
      ) => Effect.Effect<Output, Refusal | RuleBroken | SqlError, Services | Call>,
    ) =>
    (input: Input) =>
      run(input).pipe(
        Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die }),
        Effect.provideContext(services),
      ),
);

const CallsLayer = DataCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "data.get": handle(get),
    "data.list": handle(list),
    "data.count": handle(count),
    "data.left": handle(left),
    "data.write": handle(write),
  })),
);

const JobsLayer = DataJobs.toLayer(
  Effect.map(inModule, (handle) => ({
    "data.publish": handle(publishDue),
    "data.tidy": handle(tidy),
  })),
);

/** Answers the calls and jobs, and gives `Records`, `Published` and `Collections` to other modules. */
export const dataLayer = Layer.mergeAll(CallsLayer, JobsLayer, Records.layer, Published.layer).pipe(
  Layer.provideMerge(Collections.layer),
);
