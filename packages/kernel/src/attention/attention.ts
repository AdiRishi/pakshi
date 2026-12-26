import { write } from "@repo/definition/texts";
import type { AttentionItem } from "@repo/module/host";
import {
  Call,
  type Database,
  type Jobs,
  mayDo,
  type Module,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { AttentionCalls } from "./contract.ts";
import { dismiss, failedJobs, jobThing, runAgain } from "./failed-jobs.ts";

/** What asks `modules` for it. */
export const attentionModule = <Services>(
  modules: readonly Module<Services>[],
): Module<Database> => ({
  id: "attention",
  texts: "kernel.staff",
  migrations: [],
  staff: AttentionCalls,
  things: { job: jobThing(modules) },
});

/** Asks all modules. */
export const attentionLayer = <Services>(modules: readonly Module<Services>[]) =>
  AttentionCalls.toLayer(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services | Database | Jobs>();
      const finds = [failedJobs(modules), ...modules.flatMap(({ attention }) => attention ?? [])];
      return {
        "attention.list": Effect.fnUntraced(function* () {
          const { staff } = yield* Call;
          const reader = yield* staffReader;
          const found = yield* Effect.all(finds, { concurrency: 4 }).pipe(
            Effect.provideContext(services),
            Effect.orDie,
          );
          return found.flat().flatMap(({ needs, title, detail, ...item }): AttentionItem[] =>
            staff && mayDo(staff, needs)
              ? [
                  {
                    ...item,
                    title: write(title, reader),
                    detail: write(detail ?? "", reader),
                  },
                ]
              : [],
          );
        }),
        "jobs.run_again": ({ ids }) =>
          runAgain(modules, ids).pipe(
            Effect.provideContext(services),
            Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die }),
          ),
        "jobs.dismiss": ({ ids }) =>
          dismiss(modules, ids).pipe(
            Effect.provideContext(services),
            Effect.catchTag("SqlError", Effect.die),
          ),
      };
    }),
  );
