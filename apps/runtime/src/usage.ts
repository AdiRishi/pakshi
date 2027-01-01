import { hour } from "@repo/definition/time";
import { job } from "@repo/module/contract";
import {
  doing,
  type Module,
  nightly,
  onlyRefusals,
  Refusal,
  type SiteStorage,
} from "@repo/module/runtime";
import { readLocalUsageReport, usageModule } from "@repo/module/usage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { type Bound, Bindings, isStandalone, SiteObject } from "./bindings.ts";
import { measureStorage } from "./storage-usage.ts";

const inventory = job("usage.storage", {});

// A library deletion also schedules cleanup. Only the nightly run needs a bucket listing.
export const siteUsage: Module<Bindings | SiteObject> = {
  ...usageModule,
  work: [
    doing(inventory, () =>
      Effect.gen(function* () {
        const bound = yield* Bindings;
        const { storage } = yield* SiteObject;
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.promise(() => measureStorage(bound, storage, now));
      }),
    ),
  ],
  schedules: (site) => [nightly(inventory, site)],
};

const read = Effect.fnUntraced(function* (days: number, bound: Bound, storage: SiteStorage) {
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.promise(() => measureStorage(bound, storage, now));
  return yield* readLocalUsageReport({ now, days, currency: "USD", freshSince: now - hour }).pipe(
    Effect.catchTag("UsageRangeInvalid", () =>
      Effect.fail(new Refusal({ code: "invalid", message: "Try a shorter usage period." })),
    ),
    onlyRefusals,
  );
});

export const standaloneUsage = Effect.gen(function* () {
  const bound = yield* Bindings;
  if (!isStandalone(bound)) return null;
  const { storage } = yield* SiteObject;
  return (days: number) => read(days, bound, storage);
});
