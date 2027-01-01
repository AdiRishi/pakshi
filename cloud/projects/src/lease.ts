import { randomUUID } from "node:crypto";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { jsonObject } from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import { Later } from "./outcome.ts";
import type { Project } from "./platform.ts";

const Lease = Schema.Struct({ holder: Schema.String, until: Schema.Finite });
const leaseOf = (project: Project) => jsonObject(`${folderOf(project)}lease`, Lease);
type LeaseFile = ReturnType<typeof leaseOf>;

class LeaseHolder extends Context.Service<LeaseHolder, string>()(
  "@repo/cloud-projects/LeaseHolder",
) {}

export const checkLease = Effect.fnUntraced(function* (project: Project) {
  const holder = yield* LeaseHolder;
  const current = yield* leaseOf(project).read;
  if (current?.holder !== holder || current.until <= (yield* Clock.currentTimeMillis))
    return yield* new Later({ reason: "This run no longer holds the project lease." });
});

/** After this, nobody waits any more for a run that died. */
const lasts = 60_000;
const renewed = "15 seconds";
/** A renewal that takes longer could come after somebody else has taken it. */
const patience = "30 seconds";

/** `false` if somebody else has it. */
const claim = Effect.fnUntraced(function* (lease: LeaseFile, holder: string, existing = false) {
  const found = yield* lease.find;
  if (existing && !found) return false;
  const now = yield* Clock.currentTimeMillis;
  if (found && found.value.holder !== holder && found.value.until > now) return false;
  // R2 lets only one of two writers replace the same object.
  return yield* lease.replace({ holder, until: now + lasts }, found?.etag ?? null);
});

/** Once the project is deleted, there is nothing to hold, and a new file would stay for ever. */
const renew = Effect.fnUntraced(function* (lease: LeaseFile, holder: string) {
  return (yield* lease.find) === null || (yield* claim(lease, holder));
});

/** After a renewal that came too late, somebody else can have it, and then it stays as it is. */
const giveBack = Effect.fnUntraced(function* (lease: LeaseFile, holder: string) {
  const found = yield* lease.find;
  if (found?.value.holder === holder) yield* lease.replace({ holder, until: 0 }, found.etag);
});

/**
 * Does something to a project while nobody else does. Cloudflare silently loses a secret that is set
 * while a script is uploaded, and keeps no order between two uploads. So everything that changes a
 * project's scripts or domains goes through here, and nobody who calls it has to know.
 */
export const holding = Effect.fnUntraced(function* <A, E, R>(
  project: Project,
  work: Effect.Effect<A, E, R>,
  options: {
    readonly lease?: "offers" | "existing" | "turnstile";
    readonly contention?: "wait" | { readonly skip: A };
  } = {},
) {
  const { contention } = options;
  const lease =
    options.lease === "turnstile"
      ? jsonObject("turnstile/lease", Lease)
      : options.lease === "offers"
        ? jsonObject(folderOf(project) + "offers", Lease)
        : leaseOf(project);
  const holder = randomUUID();
  const isBusy = new Later({ reason: "Something else works on this project now." });
  const hold = Effect.fnUntraced(
    function* (take: typeof claim) {
      // The answer to a write can get lost. The second look then finds that this one has it.
      if ((yield* take(lease, holder)) || (yield* take(lease, holder))) return;
      return yield* isBusy;
    },
    Effect.timeoutOrElse({ duration: patience, orElse: () => Effect.fail(isBusy) }),
  );
  const acquire = hold((file, owner) => claim(file, owner, options.lease === "existing"));
  if (contention === "wait")
    yield* acquire.pipe(
      Effect.retry({
        while: (error) => error === isBusy,
        times: 8,
        schedule: Schedule.spaced("1 second"),
      }),
    );
  else if (contention) {
    const acquired = yield* acquire.pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => error === isBusy,
        () => Effect.succeed(false),
      ),
    );
    if (!acquired) return contention.skip;
  } else yield* acquire;
  const keepHolding = hold(renew).pipe(Effect.delay(renewed), Effect.forever);
  return yield* Effect.raceFirst(work, keepHolding).pipe(
    Effect.provideService(LeaseHolder, holder),
    Effect.ensuring(giveBack(lease, holder).pipe(Effect.timeout("10 seconds"), Effect.ignore)),
  );
});
