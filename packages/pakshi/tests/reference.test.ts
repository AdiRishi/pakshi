import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { expect, it } from "vitest";

it("lists the options that a field takes over from another type", async () => {
  const reference = await readFile(
    resolve(import.meta.dirname, "../dist/docs/reference.md"),
    "utf8",
  );
  const [, fromCommon = ""] = reference.split("### Options that almost every field takes");
  const [common] = fromCommon.split("\n## ");
  expect(common).toContain("- `label?: string`");
  expect(common).toContain("- `renamedFrom?: string`");
});
