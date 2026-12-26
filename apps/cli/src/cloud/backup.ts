import * as Effect from "effect/Effect";

import { openBackupCalls } from "./runtime.ts";
import type { CloudProject } from "./site.ts";
import { patiently } from "./wait.ts";

/** What `openToBackUp` in `@repo/deploy` gives for a site in its owner's account. */
export const openProjectToBackUp = Effect.fnUntraced(function* ({
  name,
  site,
  cloud,
  params,
}: CloudProject) {
  const { release, secrets } = yield* cloud.data.planBackup({ params });
  const runtime = yield* openBackupCalls(patiently(cloud.data.openBackupDoor({ params })));
  return {
    from: { account: new URL(site).host, site: name, release, secrets },
    bytes: yield* runtime.databaseSize,
    runtime,
  };
});
