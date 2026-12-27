import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import workers from "@cloudflare/workers-types/package.json" with { type: "json" };
import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

it("ships the Workers types with the module and leaves Vitest optional", async () => {
  await using copy = await installPacked(resolve(import.meta.dirname, ".."), []);
  const { installed } = copy;
  expect(await namedPackages(installed)).toEqual([
    "@cloudflare/workers-types",
    "effect",
    "node:crypto",
    "pakshi",
    "vitest",
  ]);
  expect(JSON.parse(await readFile(join(installed, "package.json"), "utf8"))).toMatchObject({
    dependencies: { "@cloudflare/workers-types": workers.version },
    peerDependencies: { pakshi: "^0.0.0" },
    peerDependenciesMeta: { vitest: { optional: true } },
  });
});
