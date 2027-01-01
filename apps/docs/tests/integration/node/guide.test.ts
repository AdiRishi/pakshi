import { mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { readGuide } from "../../../scripts/guide.ts";

async function guide(...lines: string[]) {
  await using folder = await mkdtempDisposable(join(tmpdir(), "pakshi-guide-"));
  const page = join(folder.path, "repairs.md");
  await writeFile(page, ["# Repairs", "", ...lines].join("\n"));
  return await readGuide(page, folder.path);
}

it("keeps the TypeScript definition and its importing page in separate files", async () => {
  const files = await guide(
    '```typescript title="src/site.ts"',
    'import { field } from "pakshi";',
    "export const due = field.date();",
    "```",
    "",
    '```tsx title="src/routes/index.tsx"',
    'import { due } from "../site";',
    "export const fields = { due };",
    "```",
  );
  expect(files.get("src/site.ts")?.code).toBe(
    'import { field } from "pakshi";\nexport const due = field.date();\n',
  );
  expect(files.get("src/routes/index.tsx")?.code).toBe(
    'import { due } from "../site";\nexport const fields = { due };\n',
  );
});

it.each([
  ['```typscript title="src/site.ts"', "unknown language"],
  ["```ts", "missing file name"],
  ['```ts title="../src/site.ts"', "path outside the sample project"],
  ['```ts title="src/pakshi.gen.ts"', "overwritten generated registration"],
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

it("identifies the second file when two examples would overwrite the same route", async () => {
  await expect(
    guide(
      '```tsx title="src/routes/index.tsx"',
      "export const Home = () => <h1>Repairs</h1>;",
      "```",
      '```tsx title="src/routes/index.tsx"',
      "export const Contact = () => <h1>Contact us</h1>;",
      "```",
    ),
  ).rejects.toThrow(/repairs\.md:6.*src\/routes\/index\.tsx/u);
});
