import { dayOf } from "@repo/definition/values";
import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** The day that the calendar of the business shows. */
export const today = Effect.gen(function* () {
  const { timeZone } = (yield* Call).release.definition;
  return dayOf(yield* Clock.currentTimeMillis, timeZone);
});
