import type { AudioService, SiteStorage } from "@repo/module/runtime";
import { recordAudio } from "@repo/module/usage";

import { type Bound, isStandalone } from "./bindings.ts";
import { recordOrLog } from "./failures.ts";

export function audioUsage(bound: Bound, { sql }: SiteStorage): AudioService {
  if (!isStandalone(bound))
    return (
      bound.HOSTED_AUDIO ?? {
        async submit() {
          return { kind: "unavailable" };
        },
      }
    );
  return {
    async submit(seconds, deadline, start) {
      const at = Date.now();
      if (at >= deadline) return { kind: "unavailable" };
      recordOrLog("Couldn't record submitted audio", () => recordAudio(sql, at, seconds));
      await start();
      return { kind: "started" };
    },
  };
}
