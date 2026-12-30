import { type Reader, write } from "@repo/definition/texts";
import type { AttentionItem, WaitingItem } from "@repo/module/host";
import {
  Call,
  type Database,
  defineModule,
  type Jobs,
  mayWork,
  type Module,
  type Noticed,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { attention, type FailurePosition, jobs } from "./contract.ts";
import { dismiss, failedJobs, jobThing, runAgain } from "./failed-jobs.ts";

const said = (reader: Reader, title: Noticed["title"], detail: Noticed["detail"] = "") => ({
  title: write(title, reader),
  detail: write(detail, reader),
});

/** What asks `modules` for what staff should look at. */
export const attentionModule = <Services>(
  modules: readonly Module<Services>[],
): Module<Services | Database | Jobs> => {
  /** All at the same time, because one of another author can take a while. */
  const askAll = <Found, R>(finds: readonly Effect.Effect<readonly Found[], SqlError, R>[]) =>
    Effect.map(Effect.all(finds, { concurrency: "unbounded" }), (found) => found.flat());
  const findWaiting = askAll(modules.flatMap(({ waits }) => waits ?? []));
  const findOthers = askAll<Noticed, Services | Database | Jobs | Call>([
    failedJobs(modules),
    ...modules.flatMap((one) => one.attention ?? []),
  ]);

  const waiting = Effect.fnUntraced(function* () {
    const { staff } = yield* Call;
    const reader = yield* staffReader;
    return (yield* findWaiting).flatMap(
      ({ needs, directory, title, detail, count, oldest, newest, opens }): WaitingItem[] =>
        mayWork(staff, needs, directory)
          ? [{ ...said(reader, title, detail), count, oldest, newest, opens }]
          : [],
    );
  });
  const list = Effect.fnUntraced(function* ({ after }: { readonly after?: FailurePosition }) {
    const { staff } = yield* Call;
    const reader = yield* staffReader;
    // One that never answers takes its five seconds beside the others, and not after them.
    const [waiting, others] = after
      ? ([[], yield* failedJobs(modules, after)] as const)
      : yield* Effect.all([findWaiting, findOthers], { concurrency: "unbounded" });
    const items = waiting.flatMap(({ oldest, newest, isNamed, ...item }): Noticed[] =>
      isNamed ? [] : [{ ...item, section: "waiting", at: newest ?? oldest, by: null }],
    );
    return [...items, ...others].flatMap(
      ({ needs, directory, title, detail, ...item }): AttentionItem[] =>
        mayWork(staff, needs, directory) ? [{ ...item, ...said(reader, title, detail) }] : [],
    );
  });

  return {
    id: "attention",
    texts: "kernel.staff",
    migrations: [],
    operations: [
      ...defineModule(attention, { migrations: [], handlers: { list, waiting } }).operations,
      ...defineModule(jobs, {
        migrations: [],
        handlers: {
          run_again: ({ ids }) => runAgain(modules, ids),
          dismiss: ({ ids }) => dismiss(modules, ids),
        },
      }).operations,
    ],
    things: { job: jobThing(modules) },
  };
};
