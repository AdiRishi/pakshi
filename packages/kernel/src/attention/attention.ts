import type { Json } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type { SqlError } from "effect/sql/SqlError";

import { Call } from "../calls/call.ts";
import type { Area } from "../calls/contract.ts";
import type { Database } from "../database/database.ts";
import type { Jobs } from "../jobs/jobs.ts";
import type { Module } from "../module.ts";
import type { Words } from "../words.ts";
import { AttentionCalls, type AttentionItem } from "./contract.ts";
import { dismiss, failedJobs, runAgain } from "./failed-jobs.ts";

/** Something for the people whose role has this area. */
export type Noticed = Omit<AttentionItem, "title" | "detail"> & {
  readonly area: Area;
  /** Words of Pakshi, or a name that somebody gave. */
  readonly title: Words | string;
  /** Missing if the title says everything. */
  readonly detail?: Words;
};

/** What a module knows that staff should see. Each finds a handful at most, and quickly. */
export type FindAttention<Services> = Effect.Effect<
  readonly Noticed[],
  SqlError,
  Services | Database | Call
>;

/** How a module explains a job of its own that failed, to somebody who doesn't write code. */
export interface FailedWork {
  readonly area: Area;
  /** What didn't happen, such as "Olga didn't get an email". */
  readonly title: Words;
  /** What they can do about it. If the job said why it failed, staff read that instead. */
  readonly advice?: Words;
}
export type ExplainJob = (name: string, payload: Json) => FailedWork;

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
          return found.flat().flatMap(({ area, title, detail, ...item }): AttentionItem[] =>
            staff?.areas.includes(area)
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
