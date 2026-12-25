import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** Runs something at the time that `now` says. */
export const atTime = <A, E, R>(now: () => number, work: Effect.Effect<A, E, R>) =>
  Effect.clockWith((real) => {
    const nanos = () => BigInt(now()) * 1_000_000n;
    return Effect.provideService(work, Clock.Clock, {
      currentTimeMillisUnsafe: now,
      currentTimeMillis: Effect.sync(now),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => real.sleep(duration),
    });
  });
