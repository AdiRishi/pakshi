import { hour } from "@repo/definition/time";
import { onlyRefusals, Refusal } from "@repo/module/runtime";
import { readLocalUsageReport } from "@repo/module/usage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Bindings, isStandalone } from "./bindings.ts";

const read = Effect.fnUntraced(function* (days: number) {
  const now = yield* Clock.currentTimeMillis;
  return yield* readLocalUsageReport({ now, days, currency: "USD", freshSince: now - hour }).pipe(
    Effect.catchTag("UsageRangeInvalid", () =>
      Effect.fail(new Refusal({ code: "invalid", message: "Try a shorter usage period." })),
    ),
    onlyRefusals,
  );
});

export const standaloneUsage = Effect.map(Bindings, (bound) => (isStandalone(bound) ? read : null));
