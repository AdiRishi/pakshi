import type { Json } from "@repo/protocol";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DatabaseError, Statement } from "./database.js";
import type { Invocation } from "./invocation.js";
import type { JobError } from "./jobs.js";

export class SiteError extends Schema.TaggedError<SiteError, { readonly brand: unique symbol }>()(
  "SiteError",
  {
    /** The message the site's own code threw. */
    message: Schema.String,
  },
) {}

/** Code the site registered for a module to call, such as `hook:discount`. */
export class Site extends Context.Service<
  Site,
  {
    readonly handles: (handler: string) => boolean;
    /** Waits for the site's answer. */
    readonly call: (handler: string, input: Json) => Effect.Effect<Json, SiteError, Invocation>;
    /**
     * Statements that tell the site about something that has happened, for the batch
     * that records it. Empty when the site has no handler. The key names what happened,
     * so telling the site again repeats the same job.
     */
    readonly event: (
      handler: string,
      payload: Json,
      key: string,
    ) => Effect.Effect<readonly Statement[], JobError, Invocation>;
  }
>()("runtime/Site") {}

export class Environment extends Context.Service<
  Environment,
  {
    readonly id: string;
    readonly siteOrigin: string;
    /**
     * Where anyone on the internet reaches this Runtime, ending in a slash. A module's webhook
     * is at `webhooks/<module>/<name>` below it.
     */
    readonly publicUrl: string;
    /** Whether visitors use this origin now. It is `siteOrigin` or the connected custom domain. */
    readonly serves: (origin: string) => Effect.Effect<boolean, DatabaseError>;
    /** Simulated environments never reach real providers. */
    readonly mode: "live" | "simulated";
    readonly preview: boolean;
    /** The build and deployment that is asking, or `null` outside the Site Worker. */
    readonly release: string | null;
  }
>()("runtime/Environment") {}
