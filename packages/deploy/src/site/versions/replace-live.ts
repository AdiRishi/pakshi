import * as Effect from "effect/Effect";

import {
  deployVersion,
  listLiveVersions,
  type NewVersion,
  readVersion,
  uploadVersion,
  type Version,
} from "../../cloudflare/workers.ts";
import { NoAnswer, SiteChanged } from "../errors.ts";
import type { ClaimedWorker } from "../finding/claim.ts";
import { readLabel } from "./label.ts";

interface Seen {
  readonly name: string;
  /** What was live when this command looked. */
  readonly live: Version;
}

/**
 * Another deployment or `pakshi secret set` can finish while this command works, and what this one
 * has would undo it. Cloudflare can't check and switch in one step, so a change during the switch
 * itself still goes unseen.
 */
export const checkStillLive = Effect.fnUntraced(function* ({ name, live }: Seen) {
  const [now] = yield* listLiveVersions(name);
  if (now !== live.id) return yield* new SiteChanged({ worker: name });
});

/** Rotating a site secret changes the Worker version but keeps the same release. */
export const checkSameRelease = Effect.fnUntraced(function* ({ name, live, label }: ClaimedWorker) {
  const [now] = yield* listLiveVersions(name);
  if (now === live.id) return;
  const current = now === undefined ? null : readLabel(yield* readVersion(name, now));
  if (
    label?.release === undefined ||
    current?.release !== label.release ||
    current.build !== label.build
  )
    return yield* new SiteChanged({ worker: name });
});

/** Uploads a version that takes secrets from the live one. */
export const uploadOverLive = (seen: Seen, version: NewVersion) =>
  Effect.andThen(checkStillLive(seen), uploadVersion(seen.name, version));

/**
 * Lets a version answer the requests that name it, and tests it with them. Everybody else still gets
 * the live one.
 */
export const testBesideLive = Effect.fnUntraced(function* <A, E, R>(
  seen: Seen,
  next: Version,
  test: Effect.Effect<A, E | NoAnswer, R>,
) {
  yield* checkStillLive(seen);
  yield* deployVersion(seen.name, seen.live.id, { candidate: next.id, once: true });
  return yield* test.pipe(
    // Another deployment also takes away the version that is tested here.
    Effect.tapError((error) => (error instanceof NoAnswer ? checkStillLive(seen) : Effect.void)),
  );
});

export const replaceLive = (seen: Seen, next: Version, options: { readonly once?: true } = {}) =>
  Effect.andThen(checkStillLive(seen), deployVersion(seen.name, next.id, options));
