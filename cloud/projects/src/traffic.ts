import { getLegacyScriptAndVersionSettings } from "@distilled.cloud/cloudflare/workers";
import { TrafficBinding } from "@repo/cloud-contract/installation";
import {
  burstKey,
  effectiveTraffic,
  installedTraffic,
  trafficClasses,
  trafficChoices,
  trafficKey,
  trafficProfiles,
  trafficCacheSeconds,
} from "@repo/cloud-contract/traffic";
import { Account, call } from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject } from "./account/bucket.ts";
import { ProjectRefused } from "./outcome.ts";
import { Platform } from "./platform.ts";

const Rule = Schema.Struct({
  choice: Schema.Literals(trafficChoices),
  expires: Schema.NullOr(Schema.Int),
});
export const TrafficEdit = Schema.Struct({
  ...Rule.fields,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  deployment: Schema.Literals(trafficProfiles),
  current: Schema.Literals([...trafficProfiles, "paused"]),
  accountId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString.check(Schema.isMaxLength(500), Schema.isTrimmed()),
});

const Policy = Schema.Struct({
  ...Rule.fields,
  revision: Schema.Int,
  at: Schema.Int,
  accountId: Schema.String,
  reason: Schema.String,
  previous: Rule,
});
const Burst = Schema.Struct({
  at: Schema.Int,
  kind: Schema.Literals(trafficClasses),
  refused: Schema.Boolean,
});

const checkTraffic = Effect.gen(function* () {
  const { edge, directory, traffic } = yield* Platform;
  if (!traffic) return null;
  const { id } = yield* Account;
  const { bindings } = yield* call({
    doing: "check the Edge traffic limits",
    permission: "Workers Scripts: Edit",
    operation: getLegacyScriptAndVersionSettings({ accountId: id, scriptName: edge }),
    answer: Schema.Struct({ bindings: Schema.Array(TrafficBinding) }),
  });
  const installed = installedTraffic(
    new Map(bindings.map((binding) => [binding.name, binding])),
    directory,
  );
  return installed === traffic ? installed : null;
});

const inherited = { choice: "inherit", expires: null } as const;

/** The installation bucket stays outside both site and console restores. Names are never reused. */
export const readTraffic = Effect.fnUntraced(function* (names: readonly string[]) {
  const deployment = yield* checkTraffic.pipe(Effect.orElseSucceed(() => null));
  const now = yield* Clock.currentTimeMillis;
  const sites = yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const policy = yield* jsonObject(trafficKey(name), Policy).read;
      const live = yield* jsonObject(burstKey(name, false), Burst).read;
      const previews = yield* jsonObject(burstKey(name, true), Burst).read;
      return {
        name,
        live,
        previews,
        policy,
        mode: deployment ? effectiveTraffic(deployment, policy, now) : null,
        pending: policy !== null && policy.at + trafficCacheSeconds * 1000 > now,
        expires: policy?.expires && policy.expires > now ? policy.expires : null,
      };
    }),
    { concurrency: 6 },
  );
  return { deployment, sites };
});

export const changeTraffic = Effect.fnUntraced(function* (
  name: string,
  edit: typeof TrafficEdit.Type,
  authorize: () => Promise<boolean>,
) {
  const deployment = yield* checkTraffic;
  if (!deployment)
    return yield* new ProjectRefused({
      reason: "Update the host and verify its Edge rate limiting bindings.",
    });
  const store = jsonObject(trafficKey(name), Policy);
  const saved = yield* store.find;
  const policy = saved?.value ?? null;
  const stale = new ProjectRefused({ reason: "Reload usage and review the traffic limits again." });
  if (!(yield* Effect.promise(() => authorize()))) return yield* stale;
  const now = yield* Clock.currentTimeMillis;
  if (
    deployment !== edit.deployment ||
    (policy?.revision ?? 0) !== edit.revision ||
    edit.current !== effectiveTraffic(deployment, policy, now)
  )
    return yield* stale;
  const { choice, expires, accountId, reason } = edit;
  if (expires !== null && (expires <= now || choice === "inherit"))
    return yield* new ProjectRefused({ reason: "Choose a future expiry for this site exception." });
  const previous =
    policy && (policy.expires === null || policy.expires > now)
      ? { choice: policy.choice, expires: policy.expires }
      : inherited;
  const revision = edit.revision + 1;
  if (
    !(yield* store.replace(
      { choice, expires, revision, at: now, accountId, reason, previous },
      saved?.etag ?? null,
    ))
  )
    return yield* stale;
  return { revision };
});
