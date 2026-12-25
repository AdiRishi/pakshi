import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import type {
  Call,
  Database,
  Events,
  Jobs,
  Module,
  Refusal,
  RuleBroken,
  Site,
} from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { Accounts } from "./accounts.ts";
import { left } from "./capacity/left.ts";
import { DataCalls } from "./contract/index.ts";
import { DataStaffCalls } from "./contract/staff.ts";
import { emit } from "./events/emit.ts";
import { notify, notifyJob } from "./forms/notify.ts";
import { questionsOf } from "./forms/questions.ts";
import { collectionsToRead, currentPreview } from "./previews/previews.ts";
import { publishDue, publishJob } from "./publishing/schedule.ts";
import { get } from "./reading/get.ts";
import { count, list } from "./reading/list.ts";
import { Collections } from "./schema/collections.ts";
import { prepare } from "./schema/prepare.ts";
import { dataMigrations } from "./schema/tables.ts";
import { dataAttention, explainDataJob } from "./studio/attention.ts";
import { staffHandlers } from "./studio/handlers.ts";
import { tidy } from "./tidy.ts";
import { Records } from "./writing/records.ts";
import { write } from "./writing/write.ts";

const tidyJob = call("data.tidy", { input: {}, output: Schema.Void });
const DataJobs = calls(publishJob, notifyJob, tidyJob);

/** Content, singles, records and forms: everything in `data` of a site. */
export const dataModule: Module<Database | Collections> = {
  id: "data",
  migrations: dataMigrations,
  calls: DataCalls,
  staff: DataStaffCalls,
  jobs: DataJobs,
  prepare,
  attention: dataAttention,
  explainJob: explainDataJob,
  schedules: ({ timeZone }) => [
    { name: "data.tidy", job: tidyJob._tag, payload: {}, cron: "20 3 * * *", timeZone },
  ],
};

type Services = Database | Files | Accounts | Collections | Events | Jobs | Email | Site;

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

/** Only what the site reads shows a preview. Whatever it writes is about what is published. */
const reading =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.provideServiceEffect(run(input), Collections, collectionsToRead);

const CallsLayer = DataCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "data.get": handle(reading(get)),
    "data.list": handle(reading(list)),
    "data.count": handle(reading(count)),
    "data.left": handle(left),
    "data.write": handle(write),
    "data.preview": handle(() => currentPreview),
    "events.emit": handle(emit),
    "forms.questions": handle(questionsOf),
  })),
);

const JobsLayer = DataJobs.toLayer(
  Effect.map(inModule, (handle) => ({
    "data.publish": handle(publishDue),
    "data.notify": handle(notify),
    "data.tidy": handle(tidy),
  })),
);

/** Answers the calls and jobs, and gives `Records` and `Collections` to other modules. */
export const dataLayer = Layer.mergeAll(CallsLayer, staffHandlers, JobsLayer, Records.layer).pipe(
  Layer.provideMerge(Collections.layer),
);
