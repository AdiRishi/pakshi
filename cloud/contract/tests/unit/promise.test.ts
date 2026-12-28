import { join } from "node:path";

import { commandReasons, commandVersion, releasedCommandVersion } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { endpointsOf, keepPromise } from "@repo/testing/promise";
import { expect, it } from "vitest";

import { CloudApi } from "../../src/api.ts";

it("accepts released CLI requests and keeps their success responses readable", async () => {
  const kept = keepPromise({
    file: join(import.meta.dirname, "../command.json"),
    asks: "command",
    answers: "Pakshi Cloud",
    reasons: commandReasons,
    oldest: commandVersion,
    released: releasedCommandVersion,
    numbers: "packages/definition/src/deployment-api/command-version.ts",
    // Its format says who can read it.
    apart: SiteDefinitionSchema,
    parts: endpointsOf(CloudApi),
  });
  await expect(kept).resolves.toBeUndefined();
});
