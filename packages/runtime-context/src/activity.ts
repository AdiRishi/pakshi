import {
  Caller,
  defineModule,
  group,
  screen,
  staffOperation,
  type RuntimeModule,
} from "@pakshi/runtime";
import { migrations, type JobsRuntime } from "@repo/jobs";
import { HealthProblem } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { checkHealth, withoutSettings } from "./health.ts";
import type { LoadedModules } from "./modules.ts";

const JobReport = Schema.Struct({
  failures: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      module: Schema.String,
      name: Schema.String,
      status: Schema.Literals(["retrying", "failed"]),
      attempts: Schema.Int,
      error: Schema.String,
      failedAt: Schema.String,
    }),
  ),
  schedules: Schema.Array(
    Schema.Struct({
      module: Schema.String,
      name: Schema.String,
      cron: Schema.String,
      timezone: Schema.String,
      nextAt: Schema.NullOr(Schema.String),
      lastAt: Schema.NullOr(Schema.String),
    }),
  ),
});

const failedJobs = (count: number): Studio.HealthProblem[] =>
  count
    ? [
        {
          module: "jobs",
          for: "staff",
          message: {
            en: `Background jobs that failed: ${count}`,
            fr: `Tâches en échec : ${count}`,
          },
        },
      ]
    : [];

/** The group that jobs and workflows share. */
export const activity = {
  label: { en: "Activity", fr: "Activité" },
  icon: "calendar",
} as const;

/** Background jobs and everything else that needs a person. */
export const jobsModule = (
  jobs: JobsRuntime,
  modules: () => LoadedModules,
  hostProblems: Effect.Effect<readonly Studio.HealthProblem[], Error>,
): RuntimeModule => {
  const others = Effect.suspend(() =>
    Effect.zipWith(hostProblems, checkHealth(modules()), (host, found) => [...host, ...found]),
  );
  return defineModule({
    name: "jobs",
    options: Schema.Struct({}),
    migrations,
    permissions: {
      read: {
        label: { en: "See background jobs", fr: "Voir les tâches en arrière-plan" },
        help: {
          en: "See the schedule and the reason a job failed.",
          fr: "Voir le planning et la raison d'un échec.",
        },
      },
      manage: {
        label: { en: "Manage background jobs", fr: "Gérer les tâches en arrière-plan" },
        help: {
          en: "Run a job now, and retry or dismiss one that failed.",
          fr: "Lancer une tâche, et relancer ou écarter une tâche en échec.",
        },
        needs: "read",
      },
    },
    make: () =>
      Effect.succeed({
        studio: [
          group("activity", activity, [
            screen("/activity/jobs", {
              label: { en: "Jobs", fr: "Tâches" },
              permission: "read",
              // Every failed job counts, because staff see each one in the list.
              badge: Effect.zipWith(
                jobs.countFailed,
                others,
                (failed, { length }) => failed + length,
              ),
            }),
          ]),
        ],
        staff: {
          health: staffOperation({
            permission: "read",
            input: Schema.Null,
            output: Schema.Array(HealthProblem),
            run: Effect.fnUntraced(function* () {
              const { staff } = yield* Caller;
              const found = [...failedJobs(yield* jobs.countFailed), ...(yield* others)];
              return staff?.id === "operator" ? found : found.map(withoutSettings);
            }),
          }),
          list: staffOperation({
            permission: "read",
            input: Schema.Struct({ before: Schema.optionalKey(Schema.String) }),
            output: JobReport,
            run: ({ before }) => jobs.report(before),
          }),
          retry: staffOperation({
            permission: "manage",
            input: Schema.Struct({ id: Schema.String }),
            output: Schema.Struct({ retried: Schema.Boolean }),
            run: ({ id }) => Effect.map(jobs.retry(id), (retried) => ({ retried })),
          }),
          dismiss: staffOperation({
            permission: "manage",
            input: Schema.Struct({ id: Schema.String }),
            output: Schema.Struct({ dismissed: Schema.Boolean }),
            run: ({ id }) => Effect.map(jobs.dismiss(id), (dismissed) => ({ dismissed })),
          }),
          run: staffOperation({
            permission: "manage",
            input: Schema.Struct({
              module: Schema.String,
              name: Schema.String,
              /** The job's ID. Send the same one again after a lost reply. */
              id: Schema.String.check(Schema.isUUID(4)),
            }),
            output: Schema.Struct({ started: Schema.Boolean }),
            run: ({ module, name, id }) =>
              Effect.map(jobs.runNow(module, name, id), (started) => ({ started })),
          }),
        },
      }),
  });
};
