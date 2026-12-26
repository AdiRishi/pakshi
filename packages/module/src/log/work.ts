import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ModuleFailed } from "../operations/module-failed.ts";
import { Refusal } from "../refusal.ts";
import { type Facts, keepSummary, type Line, writeLine } from "./line.ts";
import { problemOf } from "./problem.ts";

/** One request or one job, with what is known about it so far. */
export interface Work {
  /** Finds its lines and its trace. Somebody who saw an error can read it out. */
  readonly request: string;
  facts: Facts;
  hasFailed: boolean;
}
export const beginWork = (request: string, facts: Facts): Work => ({
  request,
  facts,
  hasFailed: false,
});

export const CurrentWork = Context.Reference<Work | null>("@repo/module/CurrentWork", {
  defaultValue: () => null,
});

/** Shows a developer the whole error on their own computer. Everybody else gets the line. */
export const ShowsWholeErrors = Context.Reference<boolean>("@repo/module/ShowsWholeErrors", {
  defaultValue: () => false,
});

/** Says more about the work, for its own line and every other one that comes from now on. */
export const note = (facts: Facts) =>
  Effect.map(CurrentWork, (work) => {
    if (work) work.facts = { ...work.facts, ...facts };
  });

/** A text that was put together can have a value in it, so TypeScript takes only one that is written out. */
type Sentence<What extends string> = {} extends Record<What, true> ? never : What;

const isRefusal = Schema.is(Refusal);

/** The code of a refusal, or the kind of the error and where it was. */
export function describe<E>(
  failure: Cause.Cause<E>,
): Pick<Line, "code" | "error" | "at" | "module" | "doing"> {
  const error = Cause.squash(failure);
  // Effect knows in which of our functions it was, also for an error that has no stack.
  if (isRefusal(error)) return { code: error.code };
  const problem = problemOf(error, Cause.prettyErrors(failure)[0]);
  return Schema.is(ModuleFailed)(error)
    ? { ...problem, module: error.module, doing: error.doing }
    : problem;
}

const write = (level: "warn" | "error") =>
  Effect.fnUntraced(function* <const What extends string, E>(what: Sentence<What>, error?: E) {
    const work = yield* CurrentWork;
    if (work && level === "error") work.hasFailed = true;
    const cause = Cause.isCause(error) ? error : Cause.fail(error);
    if (yield* ShowsWholeErrors)
      return console[level](what, error === undefined ? "" : Cause.pretty(cause));
    const about = error === undefined ? {} : describe(cause);
    writeLine(level, { what, request: work?.request ?? null, ...work?.facts, ...about });
  });

/** The only way into the log. It keeps the kind of an error and its place in the code, and no value. */
export const log = {
  /** Something broke, and somebody has to look at it. */
  error: write("error"),
  /** Something didn't work, and Pakshi found another way or tries again. */
  warning: write("warn"),
};

/** Writes the line of a job that has ended. Nobody reads it on a developer's own computer. */
export const finishWork = Effect.fnUntraced(function* (facts: Facts) {
  const work = yield* CurrentWork;
  if (!work || (yield* ShowsWholeErrors)) return;
  if (!keepSummary(work, work.facts)) return;
  writeLine("info", { what: "Job", request: work.request, ...work.facts, ...facts });
});
