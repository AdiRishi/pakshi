import { Call, loadRelease, releaseIdentity } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** Requests from an older page can still read and change the same published entries. */
export const liveRelease = Effect.gen(function* () {
  const { release } = yield* Call;
  const live = yield* releaseIdentity("live");
  if (!live) return undefined;
  return live.number === release.number ? release : yield* loadRelease(live.number);
});
