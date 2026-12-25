import { randomUUID } from "node:crypto";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, replaceObject } from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import { Later } from "./outcome.ts";
import type { Project } from "./platform.ts";

const Lease = Schema.fromJsonString(Schema.Struct({ holder: Schema.String, until: Schema.Finite }));

/** After this, nobody waits any more for a run that died. */
const lasts = 60_000;
const renewed = "15 seconds";
/** A renewal that takes longer could come after somebody else has taken it. */
const patience = "30 seconds";

/** `false` if somebody was faster. R2 lets only one of two writers replace the same object. */
const write = (key: string, lease: typeof Lease.Type, etag: string | null) =>
  Effect.flatMap(Effect.orDie(Schema.encodeEffect(Lease)(lease)), (text) =>
    replaceObject(key, new TextEncoder().encode(text), etag),
  );
const read = Effect.fnUntraced(function* (key: string) {
  const found = yield* readObject(key);
  if (!found) return null;
  const lease = yield* Effect.orDie(
    Schema.decodeEffect(Lease)(new TextDecoder().decode(found.bytes)),
  );
  return { ...lease, etag: found.etag };
});

/** `false` if somebody else has it. */
const claim = Effect.fnUntraced(function* (key: string, holder: string) {
  const found = yield* read(key);
  const now = yield* Clock.currentTimeMillis;
  if (found && found.holder !== holder && found.until > now) return false;
  return yield* write(key, { holder, until: now + lasts }, found?.etag ?? null);
});

/** Once the project is deleted, there is nothing to hold, and a new file would stay for ever. */
const renew = Effect.fnUntraced(function* (key: string, holder: string) {
  return (yield* read(key)) === null || (yield* claim(key, holder));
});

/** After a renewal that came too late, somebody else can have it, and then it stays as it is. */
const giveBack = Effect.fnUntraced(function* (key: string, holder: string) {
  const found = yield* read(key);
  if (found?.holder === holder) yield* write(key, { holder, until: 0 }, found.etag);
});

/**
 * Does something to a project while nobody else does. Cloudflare silently loses a secret that is set
 * while a script is uploaded, and keeps no order between two uploads. So everything that changes a
 * project's scripts or domains goes through here, and nobody who calls it has to know.
 */
export const holding = Effect.fnUntraced(function* <A, E, R>(
  project: Project,
  work: Effect.Effect<A, E, R>,
) {
  const key = `${folderOf(project)}lease`;
  const holder = randomUUID();
  const isBusy = new Later({ reason: "Something else works on this project now." });
  const hold = Effect.fnUntraced(
    function* (take: typeof claim) {
      // The answer to a write can get lost. The second look then finds that this one has it.
      if ((yield* take(key, holder)) || (yield* take(key, holder))) return;
      return yield* isBusy;
    },
    Effect.timeoutOrElse({ duration: patience, orElse: () => Effect.fail(isBusy) }),
  );
  yield* hold(claim);
  const keepHolding = hold(renew).pipe(Effect.delay(renewed), Effect.forever);
  return yield* Effect.raceFirst(work, keepHolding).pipe(
    Effect.ensuring(giveBack(key, holder).pipe(Effect.timeout("10 seconds"), Effect.ignore)),
  );
});
