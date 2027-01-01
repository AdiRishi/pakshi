import {
  needsSearchIndex,
  hasStaffScope,
  refuseFormat,
  type SiteDefinition,
} from "@repo/definition";
import * as Effect from "effect/Effect";

import type { RuntimeBuild } from "./build/runtime-build.ts";
import { openKey, orderHeaders, runtimeAsker } from "./site/asking/ask-runtime.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { LiveReleaseRefused, RuntimeFailed } from "./site/errors.ts";
import { findRuntime } from "./site/finding/look.ts";
import { checkScopeReplacement, checkScopeSupport } from "./site/versions/staff-scope.ts";

/** Where the Runtime of the live site is, and the headers with which it takes orders. */
export const openLiveRuntime = Effect.fn("openLiveRuntime")(function* (name: string) {
  const { runtime, bucket } = yield* findRuntime(name);
  const key = yield* openKey(bucket);
  const headers = Effect.map(key, (current) => orderHeaders(current));
  return { url: runtime.url, headers };
});

export const readSiteUsage = Effect.fn("readSiteUsage")(function* (name: string, days: number) {
  const { once } = runtimeAsker({ who: "Pakshi's Runtime", ...(yield* openLiveRuntime(name)) });
  const doing = "report usage";
  return yield* once(doing, ({ deployment }) => deployment.usage({ payload: { days } }), {
    timeout: "10 seconds",
  }).pipe(
    Effect.catchTag("NotYet", ({ last }) =>
      Effect.fail(
        new RuntimeFailed({
          doing,
          detail: `${last}. Check that the site has been redeployed with a Runtime that supports usage reports.`,
        }),
      ),
    ),
  );
});

/**
 * Refuses a Runtime that can't read the live release of a site, for an owner who uploads it with a
 * tool of their own. Its visitors would get errors until the next release.
 */
export const checkLiveRuntime = Effect.fn("checkLiveRuntime")(function* (
  name: string,
  build: RuntimeBuild,
  definition: SiteDefinition,
) {
  yield* checkScopeSupport(build, hasStaffScope(definition));
  // An owner can build offline, before their own tool has signed in.
  const found = yield* findRuntime(name).pipe(
    Effect.catchTag(["NotDeployed", "SignInNeeded"], () => Effect.succeed(null)),
  );
  if (!found) return { hasSearch: needsSearchIndex(definition) };
  const client = yield* openRuntime(found.runtime, found.bucket);
  yield* checkScopeReplacement(build, definition, yield* client.liveStatus, {
    site: found.site.label,
    runtime: found.runtime.label,
  });
  const [[live] = []] = yield* client.askDatabase([
    {
      sql: `SELECT json_extract(definition, '$.format') FROM pakshi_releases
        WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`,
    },
  ]);
  if (live && refuseFormat(Number(live[0]), build.accepts) !== null)
    return yield* new LiveReleaseRefused({ site: name });
  const hadIndex = found.runtime.live.bindings?.some(({ name }) => name === "AI_SEARCH") ?? false;
  return { hasSearch: needsSearchIndex(definition) || hadIndex };
});
