import * as Effect from "effect/Effect";

import { lookAtLiveSite } from "./site/look.ts";
import { openRuntime } from "./site/runtime-client.ts";

/**
 * A link with which somebody becomes an owner of the live site. For an address that is on the staff
 * already, it sets a new password.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (name: string, email: string) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, database);
  return yield* open(runtime.live).linkForOwner(email);
});
