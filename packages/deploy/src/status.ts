import * as Effect from "effect/Effect";

import { listDomains } from "./cloudflare/domains.ts";
import { lookAtLiveSite } from "./site/look.ts";
import { runtimeClient } from "./site/runtime-client.ts";
import { addressBinding, readText } from "./site/runtime-version.ts";

/** What is live, from the point of view of visitors and of the Runtime. */
export const readStatus = Effect.fn("readStatus")(function* (name: string) {
  const { site, runtime, release } = yield* lookAtLiveSite(name);
  const [{ version, live }, domains] = yield* Effect.all(
    [runtimeClient(runtime, runtime.live, true).status, listDomains(name)],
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
