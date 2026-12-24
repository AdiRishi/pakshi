import * as Data from "effect/Data";
import * as Effect from "effect/Effect";

export class DeploymentError extends Data.TaggedError("DeploymentError")<{
  readonly message: string;
  readonly cause?: unknown;
  /** What a failure left behind, if it came after the pages could have changed. */
  readonly outcome?: string;
}> {}

export function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new DeploymentError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}
