import { workerCompatibility } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { textModule } from "../../build/files.ts";
import {
  createWorker,
  deployVersion,
  uploadVersion,
  type Version,
} from "../../cloudflare/workers.ts";
import { type FoundSite, type FoundWorker, foundWorker } from "./look.ts";
import type { Names } from "./names.ts";

/** A browser that still gets it right after the first deployment asks again by itself. */
const placeholder = `export default {
  fetch: () =>
    new Response("This site isn't online yet.", { status: 503, headers: { Refresh: "2" } }),
};`;

export interface ClaimedWorker extends FoundWorker {
  readonly live: Version;
}

/**
 * Makes sure that a Worker exists and has code. The site and its Runtime are bound to each other,
 * and Cloudflare only binds a Worker that is already live.
 */
const claimWorker = Effect.fnUntraced(function* (
  name: string,
  { mark }: Names,
  found: FoundWorker | null,
) {
  const worker = found ?? foundWorker(yield* createWorker(name, mark), null, mark);
  if (worker.live) return { ...worker, live: worker.live };
  const live = yield* uploadVersion(name, {
    main: "placeholder.js",
    modules: [
      {
        ...textModule("placeholder.js", placeholder),
        content_type: "application/javascript+module",
      },
    ],
    compatibility: { date: workerCompatibility.compatibilityDate, flags: [] },
    bindings: [],
    assets: null,
    tag: "placeholder",
  });
  yield* deployVersion(name, live.id);
  const claimed: ClaimedWorker = { ...worker, live };
  return claimed;
});

/** The site's Worker comes first, because its tag says whose the rest is. */
export const claimWorkers = Effect.fn("claimWorkers")(function* ({
  names,
  site,
  runtime,
}: FoundSite) {
  return {
    site: yield* claimWorker(names.site, names, site),
    runtime: yield* claimWorker(names.runtime, names, runtime),
  };
});
