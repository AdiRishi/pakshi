import { countPasskeyOwners, linkForAccount } from "@repo/accounts/runtime";
import { acceptedFormats, type SiteDefinition } from "@repo/definition";
import { DeploymentApi, type StudioOwnership } from "@repo/definition/deployment-api";
import { listGivenUp, nameRelease } from "@repo/kernel";
import { keepReleases } from "@repo/module/host";
import { Refusal } from "@repo/module/runtime";
import { disconnectProviders } from "@repo/payments/runtime";
import {
  advanceOwnership,
  inviteFirstOwner,
  succession,
  previewStudio,
  removeAddresses,
} from "@repo/staff/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { overdue } from "../backup/module.ts";
import { backupSource } from "../backup/source.ts";
import { modeOf, Bindings, SiteObject, Versions } from "../bindings.ts";
import { calling } from "../calling.ts";
import { hasTable } from "../has-table.ts";
import { modules } from "../modules.ts";
import {
  goLive,
  knownReleases,
  liveRelease,
  prepareRelease,
  refuseHalfRestored,
  refuseHalfRewound,
} from "../releases.ts";
import { staffScopeNeeded } from "../staff-scope.ts";
import { standaloneUsage } from "../usage.ts";
import { openCandidate } from "./candidate.ts";
import { orRefuse } from "./only-deployer.ts";
import { beginRecovery, confirmRecovery, recoveryStatus } from "./recovery.ts";

const status = Effect.gen(function* () {
  const versions = yield* Versions;
  const scope = versions.staffScope;
  const capable = scope
    ? yield* Effect.filter(versions.all, (version) => Effect.promise(() => scope.capable(version)))
    : [];
  const live = (yield* hasTable("pakshi_releases"))
    ? yield* nameRelease("live").pipe(Effect.catchTag("Refusal", () => Effect.succeed(null)))
    : null;
  return {
    ...(scope && { staffScope: { required: scope.required(), capable } }),
    version: versions.own,
    worker: (yield* Bindings).VERSION?.id ?? null,
    accepts: acceptedFormats,
    live: live && live.number,
    runtimes: { live: versions.live(), all: versions.all },
    releases: (yield* knownReleases).map((release) => ({
      release,
      version: versions.versionOf(release),
    })),
  };
}).pipe(orRefuse);

const switchRuntime = Effect.fnUntraced(function* (to: string) {
  const versions = yield* Versions;
  if (!versions.all.includes(to))
    return yield* new Refusal({
      code: "not_found",
      message: `This site's Runtime Worker has no version ${to}.`,
      fix: "Deploy the site again.",
    });
  const scope = versions.staffScope;
  if (scope?.required() && !(yield* Effect.promise(() => scope.capable(to))))
    return yield* new Refusal({ code: "invalid", message: staffScopeNeeded });
  versions.switchTo(to);
  return { live: to };
}, orRefuse);

const leftBehind = Effect.fnUntraced(function* (next: SiteDefinition) {
  const keptUntil = (yield* Clock.currentTimeMillis) + keepReleases;
  const live = yield* liveRelease;
  if (!live) return { values: [], remarks: [], keptUntil };
  const found = yield* Effect.forEach(
    modules,
    ({ leavesBehind }) => leavesBehind?.(live.definition, next) ?? Effect.succeed([]),
  );
  const remarks = yield* Effect.forEach(
    modules,
    (module) => module.remarks?.(live.definition, next) ?? Effect.succeed([]),
  );
  return { values: found.flat(), remarks: remarks.flat(), keptUntil };
}, orRefuse);

/** What the old key has locked can't be opened with another one, so it goes. */
const renewKey = Effect.fnUntraced(function* (duringRewind: boolean) {
  // If that rewind fails, the old key comes back with the records.
  if (!duringRewind) yield* refuseHalfRewound;
  if (!(yield* hasTable("pakshi_releases")))
    return yield* new Refusal({
      code: "invalid",
      message: "This site has no data yet, so nobody can have its key.",
    });
  const { storage, renewKey: renew } = yield* SiteObject;
  storage.transactionSync(() => {
    for (const statement of backupSource(storage).rules.withoutKey) storage.sql.exec(statement);
    renew();
  });
}, orRefuse);

/** Before the first release is prepared, there are no tables and no staff. */
const removeStaff = Effect.fnUntraced(function* (emails: readonly string[]) {
  if (!(yield* hasTable("staff_users"))) return { removed: [], hasOwner: true, staying: [] };
  return yield* calling({ actor: "business" }, removeAddresses(emails));
});

const setupAuthority = Effect.fnUntraced(function* (hosted: typeof StudioOwnership.Type | null) {
  const bound = yield* Bindings;
  const mode = modeOf(bound);
  if (mode !== "preview") {
    if (!bound.DEPLOYERS && !hosted)
      return { kind: mode === "local" ? "local" : "standalone" } as const;
    if (bound.DEPLOYERS && hosted?.studio === bound.STUDIO_ADDRESS)
      return { kind: "hosted", ownership: hosted.ownership } as const;
  }
  return yield* new Refusal({
    code: "not_allowed",
    message: "This setup request belongs to another Studio.",
  });
});

export const deploymentCalls = HttpApiBuilder.group(DeploymentApi, "deployment", (calls) =>
  calls
    .handle("status", () => status)
    .handle("usage", ({ payload }) =>
      Effect.gen(function* () {
        const read = yield* standaloneUsage;
        if (!read)
          return yield* new Refusal({
            code: "not_allowed",
            message: "Only a standalone site can report its local usage.",
          });
        yield* refuseHalfRestored;
        yield* refuseHalfRewound;
        if (!(yield* hasTable("pakshi_usage")))
          return yield* new Refusal({
            code: "invalid",
            message: "This site has no usage records yet.",
            fix: "Deploy the site before checking its usage.",
          });
        return yield* read(payload.days);
      }).pipe(orRefuse),
    )
    .handle("problems", () =>
      calling(
        { actor: "business" },
        Effect.gen(function* () {
          const jobs = yield* listGivenUp;
          const at = yield* overdue;
          return at === null
            ? jobs
            : [...jobs, { what: "backups.overdue", count: 1, since: at, at, request: null }];
        }),
      ).pipe(
        // Before the first release is live there is none.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
        Effect.map((problems) => ({ problems })),
        orRefuse,
      ),
    )
    .handle("switchRuntime", ({ payload }) => switchRuntime(payload.to))
    .handle("leftBehind", ({ payload }) => leftBehind(payload))
    .handle("prepare", ({ payload }) =>
      Effect.gen(function* () {
        const release = yield* prepareRelease(payload);
        (yield* Versions).prepare(release, yield* knownReleases);
        return { release };
      }).pipe(orRefuse),
    )
    .handle("activate", ({ payload: { release } }) =>
      Effect.gen(function* () {
        yield* goLive(release);
        return { live: release };
      }).pipe(orRefuse),
    )
    .handle("disconnect", () =>
      Effect.flatMap(hasTable("payments_webhooks"), (installed) =>
        installed ? calling({ actor: "business" }, disconnectProviders) : Effect.succeed([]),
      ).pipe(
        // Pakshi only makes one when a release goes live, and there was none.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
        Effect.map((webhooks) => ({ webhooks })),
        orRefuse,
      ),
    )
    .handle("rest", () => Effect.map(SiteObject, ({ resting }) => resting.set(true)))
    .handle("renewKey", ({ payload }) => renewKey(payload.duringRewind))
    .handle("previewStudio", ({ payload }) =>
      Effect.gen(function* () {
        if (modeOf(yield* Bindings) !== "preview")
          return yield* new Refusal({ code: "not_allowed", message: "This is not a preview." });
        return yield* calling({ actor: "business" }, previewStudio(payload.email));
      }).pipe(orRefuse),
    )
    .handle("succession", ({ payload: { studio, request } }) =>
      Effect.gen(function* () {
        const bound = yield* Bindings;
        if (!bound.DEPLOYERS || modeOf(bound) !== "live" || studio !== bound.STUDIO_ADDRESS)
          return yield* new Refusal({
            code: "not_allowed",
            message: "Only this Studio's host can review succession.",
          });
        yield* refuseHalfRewound;
        return yield* calling({ actor: "business" }, succession(request));
      }).pipe(orRefuse),
    )
    .handle("recovery", () => recoveryStatus)
    .handle("startRecovery", ({ payload }) => beginRecovery(payload))
    .handle("confirmRecovery", ({ payload }) => confirmRecovery(payload))
    .handle("inviteFirstOwner", ({ payload }) =>
      Effect.gen(function* () {
        const authority = yield* setupAuthority(payload.hosted);
        return yield* calling({ actor: "business" }, inviteFirstOwner(payload, authority));
      }).pipe(orRefuse),
    )
    .handle("advanceOwnership", ({ payload }) =>
      Effect.gen(function* () {
        yield* setupAuthority(payload);
        // Preparation creates the table. Cloud resends the generation before each nomination.
        if (yield* hasTable("staff_setup")) yield* advanceOwnership(payload.ownership);
      }).pipe(orRefuse),
    )
    .handle("removeStaff", ({ payload }) => orRefuse(removeStaff(payload.emails)))
    .handle("linkForAccount", ({ payload }) =>
      Effect.flatMap(Bindings, (bound) =>
        // On their own computer, a developer is whoever invites people.
        orRefuse(
          calling(
            { actor: "business" },
            linkForAccount(payload.email, { invites: modeOf(bound) === "local" }),
          ),
        ),
      ),
    )
    .handle("countPasskeys", () =>
      Effect.map(Effect.orDie(countPasskeyOwners), (people) => ({ people })),
    )
    .handle("openCandidate", ({ query }) =>
      Effect.flatMap(Bindings, (bindings) =>
        Effect.promise(() => openCandidate(bindings, query.path)),
      ),
    ),
);
