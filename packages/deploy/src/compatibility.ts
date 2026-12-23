import { isDeepStrictEqual } from "node:util";

import type { ReleaseBuild } from "@repo/release-format";

export function checkCompatibility(current: ReleaseBuild, next: ReleaseBuild) {
  if (!isDeepStrictEqual(current.config, next.config)) {
    throw new Error(
      "The selected build requires a different module configuration. Keep the live Runtime configuration to publish or roll back site code.",
    );
  }
}
