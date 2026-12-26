import { Call, Limits, type Noticed } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { unusedCodes } from "./limits.ts";

/** Tells staff that new people get no code at the moment, and why. */
export const findManyCodes = Effect.gen(function* () {
  const { minutesLeft } = yield* Limits;
  const { timeZone } = (yield* Call).release.definition;
  const now = yield* Clock.currentTimeMillis;
  for (const limit of unusedCodes.toReversed()) {
    const minutes = yield* minutesLeft([limit]);
    if (minutes === null) continue;
    const until = now + minutes * 60_000;
    const one: Noticed = {
      kind: "accounts.many_codes",
      needs: "settings.edit",
      section: "problem",
      title: forStaff.said("codes.many"),
      detail: forStaff.said("codes.manyWhy", {
        count: limit.most,
        until: { moment: until, timeZone },
      }),
      count: null,
      at: until - limit.minutes * 60_000,
      by: null,
      opens: null,
    };
    return [one];
  }
  return [];
});
