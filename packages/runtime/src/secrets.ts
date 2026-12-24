import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { InvalidRelease } from "./module.js";

/**
 * Private values that the host keeps for a module, such as the operator's account key. Site
 * code and staff never see them.
 */
export class Secrets extends Context.Service<
  Secrets,
  {
    /**
     * Reads `PAKSHI_<MODULE>_<NAME>`. A missing or malformed value stops the release, with
     * a message made from `expects`, such as "an HTTPS address". Only call it for a setting
     * the module needs. A simulated environment has no settings, so check `Environment.mode`
     * first and use a stand-in for the provider there.
     */
    readonly get: <A>(
      name: string,
      value: Schema.Codec<A, string>,
      expects: string,
    ) => Effect.Effect<A, InvalidRelease>;
    /** Like `get`, for a setting that may be missing. Gives `null` then. */
    readonly find: <A>(
      name: string,
      value: Schema.Codec<A, string>,
      expects: string,
    ) => Effect.Effect<A | null, InvalidRelease>;
    /**
     * A key that Pakshi makes for this environment, such as one that signs cookies. It is 64
     * hexadecimal characters and stays the same in every release. Each module and name has its
     * own. Neither the database nor a backup holds it.
     */
    readonly key: (name: string) => Effect.Effect<string>;
  }
>()("runtime/Secrets") {}
