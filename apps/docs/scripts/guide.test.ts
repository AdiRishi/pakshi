import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { readGuide } from "./guide.ts";

async function guide(...lines: string[]) {
  await using folder = await mkdtempDisposable(join(tmpdir(), "pakshi-guide-"));
  const page = join(folder.path, "repairs.md");
  await writeFile(page, ["# Repairs", "", ...lines].join("\n"));
  return await readGuide(page, folder.path);
}

it("includes the TypeScript file a reader copies from a typescript fence", async () => {
  const files = await guide(
    '```typescript title="src/site.ts"',
    'import { field } from "pakshi";',
    "export const due = field.date();",
    "```",
  );
  expect(files.get("src/site.ts")?.code).toBe(
    'import { field } from "pakshi";\nexport const due = field.date();\n',
  );
});

it.each([
  ['```typscript title="src/site.ts"', "unknown language"],
  ["```ts", "missing file name"],
  ['```ts title="src/site.js"', "wrong extension"],
  ['```text title="src/site.ts"', "source marked as text"],
])("points to the broken sample for %s (%s)", async (opening) => {
  await expect(guide(opening, "export const site = {};", "```")).rejects.toThrow(/repairs\.md:3/u);
});

it("points to the unclosed sample when the next file starts", async () => {
  await expect(
    guide(
      '```ts title="src/site.ts"',
      "export const site = {};",
      '```ts title="src/pages.ts"',
      'import { site } from "./site";',
      "```",
    ),
  ).rejects.toThrow(/repairs\.md:3/u);
});

it("identifies the page and line linking to a missing guide", async () => {
  await expect(guide("See [the board](./board.md).")).rejects.toThrow(/repairs\.md:3.*board\.md/u);
});
