import * as Effect from "effect/Effect";

import { openRuntime } from "./site/asking/runtime-client.ts";
import { findRuntime } from "./site/finding/look.ts";

const openLive = Effect.fnUntraced(function* (name: string) {
  const { runtime, bucket } = yield* findRuntime(name);
  return yield* openRuntime(runtime, bucket);
});

export const inviteFirstOwner = Effect.fn("inviteFirstOwner")(function* (
  name: string,
  email: string,
  replace: string | null,
) {
  return yield* (yield* openLive(name)).inviteFirstOwner({ email, replace, hosted: null });
});

/** A link with which somebody signs in on the live site itself, without a code by email. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (name: string, email: string) {
  return yield* (yield* openLive(name)).linkForAccount(email);
});
