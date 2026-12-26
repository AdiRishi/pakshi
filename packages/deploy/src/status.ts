import * as Effect from "effect/Effect";

import { listDomains } from "./cloudflare/domains.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { findRuntime } from "./site/finding/look.ts";
import { addressBinding, readPlace } from "./site/versions/bindings.ts";
import { readText } from "./site/versions/runtime-version.ts";

/** What is live, from the point of view of visitors and of the Runtime. */
export const readStatus = Effect.fn("readStatus")(function* (name: string) {
  const { site, runtime, bucket, release } = yield* findRuntime(name);
  const open = yield* openRuntime(runtime, bucket);
  const client = open();
  const [{ version, live }, problems, domains] = yield* Effect.all(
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
    release: release ?? live,
    runtime: version,
    /** A deployment stopped after visitors got the release, and before the Runtime knew. */
    unfinished: release !== null && live !== release,
    /** What Pakshi has given up, or `null` if nobody could say. */
    problems,
  };
});
