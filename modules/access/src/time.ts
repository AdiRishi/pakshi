import { epochMillis } from "@repo/definition/time";
import type { WireDate } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { forStaff } from "./texts/staff/index.ts";

/** Until when somebody gives access. Without an end, it is for good. */
export const checkTime = Effect.fnUntraced(function* (given: WireDate | null) {
  const now = yield* Clock.currentTimeMillis;
  const until = given && new Date(epochMillis(given.$date));
  if (until && until.getTime() <= now)
    return yield* new Refusal({
      code: "invalid",
      message: "until isn't a time that is still to come.",
      says: forStaff.said("dayPassed"),
      fields: ["until"],
    });
  return { now, until };
});
