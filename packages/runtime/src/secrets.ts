import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { InvalidRelease } from "./module.js";

/**
 * Settings that the site's operator keeps on the host, such as an account key. Site code
 * and staff never see them.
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
  }
>()("runtime/Secrets") {}
