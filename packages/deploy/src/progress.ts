import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Hears what a long command does next, in words for a person. */
export const Progress = Context.Reference<(step: string) => Effect.Effect<void>>(
  "@repo/deploy/Progress",
  { defaultValue: () => () => Effect.void },
);

/** Says what comes next. */
export const report = (step: string) => Effect.flatMap(Progress, (tell) => tell(step));
