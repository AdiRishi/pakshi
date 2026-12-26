import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

it("asks npm only for pakshi and Effect, and for Vitest in the test kit", async () => {
  await using copy = await installPacked(resolve(import.meta.dirname, ".."), []);
  const { installed } = copy;
  expect(await namedPackages(installed)).toEqual(["effect", "node:crypto", "pakshi", "vitest"]);
  expect(JSON.parse(await readFile(join(installed, "package.json"), "utf8"))).toMatchObject({
    peerDependencies: { pakshi: "^0.0.0" },
  });
});
