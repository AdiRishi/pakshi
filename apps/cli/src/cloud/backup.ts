import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";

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
  const fs = yield* FileSystem.FileSystem;
  return {
    from: { account: new URL(site).host, site: name, release, secrets },
    runtime: yield* openBackupCalls(patiently(cloud.data.openBackupDoor({ params }))),
    exportTo: (path: string, bookmark: string) =>
      patiently(
        Effect.flatMap(
          cloud.data.exportDatabase({
            params,
            payload: { bookmark },
            responseMode: "response-only",
          }),
          ({ stream }) => Stream.run(stream, fs.sink(path, { mode: 0o600 })),
        ),
      ).pipe(Effect.as(true)),
  };
});
