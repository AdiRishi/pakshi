import * as Effect from "effect/Effect";

/** Does all of these one after another, whatever fails, and then fails with the first failure. */
export const eachForItself = <E, R>(work: readonly Effect.Effect<unknown, E, R>[]) =>
  Effect.validate(work, (one) => one, { discard: true }).pipe(Effect.mapError(([first]) => first));
