import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

/** Pakshi Cloud never waits longer than this on purpose. What is longer limits something that hangs. */
const longestPause = 5000;

/** A clock that moves at once when somebody pauses, and otherwise only when a test moves it. */
export function quickClock() {
  const clock = Effect.runSync(Effect.scoped(TestClock.make()));
  return {
    ...clock,
    sleep: (duration: Duration.Duration) =>
      Duration.toMillis(duration) <= longestPause ? clock.adjust(duration) : clock.sleep(duration),
  };
}
