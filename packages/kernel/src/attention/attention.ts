import type { AttentionItem } from "@repo/module/host";
import { Call, type Database, type Jobs, mayDo, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { AttentionCalls } from "./contract.ts";
import { dismiss, failedJobs, runAgain } from "./failed-jobs.ts";

export const attentionModule: Module = {
  id: "attention",
  migrations: [],
  staff: AttentionCalls,
};

/** Asks all modules. */
export const attentionLayer = <Services>(modules: readonly Module<Services>[]) =>
  AttentionCalls.toLayer(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services | Database | Jobs>();
      const finds = [failedJobs(modules), ...modules.flatMap(({ attention }) => attention ?? [])];
      return {
        "attention.list": Effect.fnUntraced(function* () {
          const { staff } = yield* Call;
          const found = yield* Effect.all(finds, { concurrency: 4 }).pipe(
            Effect.provideContext(services),
            Effect.orDie,
          );
          return found.flat().flatMap(({ needs, title, detail, ...item }): AttentionItem[] =>
            staff && mayDo(staff, needs)
              ? [
                  {
                    ...item,
                    title: Predicate.isString(title) ? title : title[staff.language],
                    detail: detail?.[staff.language] ?? "",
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
