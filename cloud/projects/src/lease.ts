import { randomUUID } from "node:crypto";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { deleteObject, readObject, replaceObject } from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import { Later } from "./outcome.ts";
import type { Project } from "./platform.ts";

const Lease = Schema.fromJsonString(Schema.Struct({ holder: Schema.String, until: Schema.Finite }));

/** After this, nobody waits any more for a run that died. */
const lasts = 60_000;
const renewed = "15 seconds";
/** A renewal that takes longer could come after somebody else has taken it. */
const patience = "30 seconds";

/** `false` if somebody else has it. R2 lets only one of two writers replace the same object. */
const claim = Effect.fnUntraced(function* (key: string, holder: string) {
  const found = yield* readObject(key);
  const now = yield* Clock.currentTimeMillis;
  if (found) {
    const lease = yield* Effect.orDie(
      Schema.decodeEffect(Lease)(new TextDecoder().decode(found.bytes)),
    );
    if (lease.holder !== holder && lease.until > now) return false;
  }
  const text = JSON.stringify({ holder, until: now + lasts });
  return yield* replaceObject(key, new TextEncoder().encode(text), found?.etag ?? null);
});

/** Whoever holds it has renewed it a moment ago, so nobody can have taken it in between. */
const giveBack = Effect.fnUntraced(function* (key: string, holder: string) {
  const found = yield* readObject(key);
  if (new TextDecoder().decode(found?.bytes).includes(holder)) yield* deleteObject(key);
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
  const hold = Effect.gen(function* () {
    // The answer to a write can get lost. The second look then finds that this one has it.
    if ((yield* claim(key, holder)) || (yield* claim(key, holder))) return;
    return yield* isBusy;
  }).pipe(Effect.timeoutOrElse({ duration: patience, orElse: () => Effect.fail(isBusy) }));
  yield* hold;
  return yield* Effect.raceFirst(work, hold.pipe(Effect.delay(renewed), Effect.forever)).pipe(
    Effect.ensuring(giveBack(key, holder).pipe(Effect.timeout("10 seconds"), Effect.ignore)),
  );
});
