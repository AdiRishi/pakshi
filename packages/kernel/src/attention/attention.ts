import { type Reader, write } from "@repo/definition/texts";
import type { AttentionItem, WaitingItem } from "@repo/module/host";
import {
  Call,
  type Database,
  type Jobs,
  mayDo,
  type Module,
  type Noticed,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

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

type Asking<Services> = Services | Database | Jobs | Call;

const said = (reader: Reader, title: Noticed["title"], detail: Noticed["detail"] = "") => ({
  title: write(title, reader),
  detail: write(detail, reader),
});

/** Asks all modules. */
export const attentionLayer = <Services>(modules: readonly Module<Services>[]) =>
  AttentionCalls.toLayer(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services | Database | Jobs>();
      const ask = <Found>(
        finds: readonly Effect.Effect<readonly Found[], SqlError, Asking<Services>>[],
      ) =>
        Effect.all(finds, { concurrency: 4 }).pipe(
          Effect.provideContext(services),
          Effect.orDie,
          Effect.map((found) => found.flat()),
        );
      const findWaiting = ask(modules.flatMap(({ waits }) => waits ?? []));
      const findOthers = ask<Noticed>([
        failedJobs(modules),
        ...modules.flatMap(({ attention }) => attention ?? []),
      ]);
      return {
        "attention.waiting": Effect.fnUntraced(function* () {
          const { staff } = yield* Call;
          const reader = yield* staffReader;
          return (yield* findWaiting).flatMap(
            ({ needs, title, detail, count, oldest, newest, opens }): WaitingItem[] =>
              mayDo(staff, needs)
                ? [{ ...said(reader, title, detail), count, oldest, newest, opens }]
                : [],
          );
        }),
        "attention.list": Effect.fnUntraced(function* () {
          const { staff } = yield* Call;
          const reader = yield* staffReader;
          const waiting = (yield* findWaiting).flatMap(
            ({ oldest, newest, isNamed, ...item }): Noticed[] =>
              isNamed ? [] : [{ ...item, section: "waiting", at: newest ?? oldest, by: null }],
          );
          return [...waiting, ...(yield* findOthers)].flatMap(
            ({ needs, title, detail, ...item }): AttentionItem[] =>
              mayDo(staff, needs) ? [{ ...item, ...said(reader, title, detail) }] : [],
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
