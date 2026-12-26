import { join } from "node:path";

import { ImportCalls } from "@repo/data/contract/importing";
import { acceptedFormats, formatReasons, releasedFormat } from "@repo/definition";
import { DeploymentApi } from "@repo/definition/deployment-api";
import { commandReasons, commandVersion, releasedCommandVersion } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { filesModule } from "@repo/files/runtime";
import { isForSite } from "@repo/module/host";
import { Refusal } from "@repo/module/runtime";
import { endpointsOf, keepPromise, type Part, partsOf } from "@repo/testing/promise";
import { expect, it } from "vitest";

import { modules } from "../../src/modules.ts";
import { SiteMessage } from "../../src/routes/site.ts";

const operationsOf = (some: typeof modules, isAsked: typeof isForSite = () => true) =>
  some
    .flatMap(({ operations = [] }) => operations)
    .filter(({ about: { who } }) => !who.modules && isAsked(who))
    .map(({ name, schemas }) => [name, schemas] as const);

it("goes on with sites that were built before", async () => {
  const kept = keepPromise({
    file: join(import.meta.dirname, "site.json"),
    asks: "site",
    answers: "Runtime",
    reasons: formatReasons,
    oldest: acceptedFormats.oldest,
    released: releasedFormat,
    numbers: "packages/definition/src/site/format.ts",
    parts: {
      "a definition": { input: SiteDefinitionSchema },
      "a message": { input: SiteMessage },
      "a refusal": { output: Refusal },
      ...partsOf(modules.flatMap(({ calls = [] }) => calls)),
      ...Object.fromEntries<Part>(operationsOf(modules, isForSite)),
    },
  });
  await expect(kept).resolves.toBeUndefined();
});

it("goes on with commands from before", async () => {
  const kept = keepPromise({
    file: join(import.meta.dirname, "command.json"),
    asks: "command",
    answers: "Runtime",
    reasons: commandReasons,
    oldest: commandVersion,
    released: releasedCommandVersion,
    numbers: "packages/definition/src/deployment-api/command-version.ts",
    // Its format says who can read it.
    apart: SiteDefinitionSchema,
    parts: {
      ...endpointsOf(DeploymentApi),
      ...partsOf([ImportCalls]),
      ...Object.fromEntries<Part>(operationsOf([filesModule])),
    },
  });
  await expect(kept).resolves.toBeUndefined();
});
