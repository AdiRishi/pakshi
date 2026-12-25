import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { SignInNeeded } from "./errors.ts";

/** Asked before every request, because a sign-in can run out during a long deployment. */
export class Credentials extends Context.Service<
  Credentials,
  { readonly token: Effect.Effect<Redacted.Redacted, SignInNeeded> }
>()("@repo/deploy/Credentials") {}
