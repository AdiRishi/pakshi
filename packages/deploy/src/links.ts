import * as Effect from "effect/Effect";

import { openRuntime } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

const openLive = Effect.fnUntraced(function* (name: string) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, database);
  return open(runtime.live);
});

/**
 * A link with which somebody becomes an owner of the live site. For an address that is on the staff
 * already, it sets a new password.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (name: string, email: string) {
  return yield* (yield* openLive(name)).linkForOwner(email);
});

/** A link with which somebody signs in on the live site itself, without a code by email. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (name: string, email: string) {
  return yield* (yield* openLive(name)).linkForAccount(email);
});
