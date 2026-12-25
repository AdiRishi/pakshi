import * as Effect from "effect/Effect";

import { listDomains } from "./cloudflare/domains.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";
import { addressBinding } from "./site/versions/bindings.ts";
import { readText } from "./site/versions/runtime-version.ts";

/** What is live, from the point of view of visitors and of the Runtime. */
export const readStatus = Effect.fn("readStatus")(function* (name: string) {
  const { site, runtime, database, release } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, database);
  const [{ version, live }, domains] = yield* Effect.all(
    [open(runtime.live).status, listDomains(name)],
    { concurrency: "unbounded" },
  );
  return {
    name,
    main: readText(runtime.live, addressBinding) ?? site.url,
    addresses: [site.url, ...domains.map(({ hostname }) => `https://${hostname}`)],
    /** Where staff sign in to Studio. */
    studio: runtime.url,
    release,
    runtime: version,
    /** A deployment stopped after visitors got the release, and before the Runtime knew. */
    unfinished: live !== release,
  };
});
