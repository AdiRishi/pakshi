import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * What one request has found out already, for work that goes through many things one by one. What
 * asks somebody outside can then ask about all of them at once. `null` if nobody keeps anything.
 */
export const Memory = Context.Reference<Map<string, unknown> | null>("@repo/module/Memory", {
  defaultValue: () => null,
});

/** Keeps what this work finds out until it is done. */
export const remembering = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => Effect.provideService(work, Memory, new Map()));
