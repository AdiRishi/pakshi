import * as Effect from "effect/Effect";

import { listDomains } from "./cloudflare/domains.ts";
import { openRuntime, releaseStatus } from "./site/asking/runtime-client.ts";
import { findRuntime } from "./site/finding/look.ts";
import { addressBinding, readPlace } from "./site/versions/bindings.ts";
import { readText } from "./site/versions/runtime-version.ts";

/** What is live, from the point of view of visitors and of the Runtime. */
export const readStatus = Effect.fn("readStatus")(function* (name: string) {
  const { site, runtime, bucket, release } = yield* findRuntime(name);
  const client = yield* openRuntime(runtime, bucket);
  const [status, problems, domains] = yield* Effect.all(
    [client.status, client.problems, listDomains(name)],
    { concurrency: "unbounded" },
  );
  return {
    name,
    main: readText(runtime.live, addressBinding) ?? site.url,
    addresses: [site.url, ...domains.map(({ hostname }) => `https://${hostname}`)],
    /** Where staff sign in to Studio. */
    studio: runtime.url,
    /** Where the database was made: near visitors there, or `null` if nobody chose. */
    visitors: readPlace(runtime.live),
    release: release ?? status.live,
    runtime: status.version,
    unfinished: release !== null && !releaseStatus(status, release).active,
    /** What Pakshi has given up, or `null` if nobody could say. */
    problems,
  };
});
