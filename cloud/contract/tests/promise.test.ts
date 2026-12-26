import { join } from "node:path";

import { commandVersion } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { endpointsOf, keepPromise } from "@repo/testing/promise";
import { expect, it } from "vitest";

import { CloudApi } from "../src/api.ts";

it("goes on with commands from before", async () => {
  const kept = keepPromise({
    file: join(import.meta.dirname, "command.json"),
    asks: "command",
    answers: "Pakshi Cloud",
    number: { now: commandVersion, oldest: commandVersion },
    // Its format says who can read it.
    apart: SiteDefinitionSchema,
    raise:
      "add a reason in packages/definition/src/deployment-api/command-version.ts. Everybody with a command from before it has to update it. Then run tooling/e2e/scripts/build-earlier.ts.",
    parts: endpointsOf(CloudApi),
  });
  await expect(kept).resolves.toBeUndefined();
});
