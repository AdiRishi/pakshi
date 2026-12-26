import type { Said } from "@repo/definition/texts";
import { Call, Limits, type Noticed } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { allOf, minutesUntilOpen, mostOpen } from "./open-codes.ts";

interface Moment {
  readonly moment: number;
  readonly timeZone: string;
}

/** Tells staff that new people get no code at the moment, and why. */
export const findManyCodes = Effect.gen(function* () {
  const { timeZone } = (yield* Call).release.definition;
  const now = yield* Clock.currentTimeMillis;
  const problem = (minutes: number, during: number, why: (until: Moment) => Said): Noticed => {
    const until = now + minutes * 60_000;
    return {
      kind: "accounts.many_codes",
      needs: "settings.edit",
      section: "problem",
      title: forStaff.said("codes.many"),
      detail: why({ moment: until, timeZone }),
      count: null,
      at: until - during * 60_000,
      by: null,
      opens: null,
    };
  };
  const all = yield* allOf;
  const [ofHost] = all;
  const untilMore = yield* (yield* Limits).minutesLeft(all);
  if (ofHost && untilMore !== null)
    return [
      problem(untilMore, ofHost.minutes, (until) =>
        forStaff.said("codes.allWhy", { count: ofHost.most, until }),
      ),
    ];
  for (const limit of mostOpen.toReversed()) {
    const minutes = yield* minutesUntilOpen(limit);
    if (minutes === null) continue;
    return [
      problem(minutes, limit.minutes, (until) =>
        forStaff.said("codes.manyWhy", { count: limit.codes, until }),
      ),
    ];
  }
  return [];
});
