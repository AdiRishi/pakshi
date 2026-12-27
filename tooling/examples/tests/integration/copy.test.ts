import { existsSync } from "node:fs";
import { mkdir, mkdtempDisposable, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { copyExample } from "../../copy.ts";

it("starts each demo without the developer's data, secrets or previous demo edits", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "example-reset-"));
  const source = join(folder.path, "example");
  const original = join(source, ".pakshi/data");
  await mkdir(original, { recursive: true });
  await writeFile(join(original, "records"), "private");
  await writeFile(join(source, ".dev.vars"), "TOKEN=private");
  await writeFile(join(source, "pakshi.json"), '{"name":"live"}');
  await symlink(original, join(source, "saved"));
  await mkdir(join(source, "node_modules"));
  await mkdir(join(source, "demo"));
  await writeFile(join(source, "demo/lots.csv"), "12 boxes");

  const first = join(folder.path, "first");
  await copyExample(source, first);
  for (const path of [".pakshi", ".dev.vars", "pakshi.json", "saved"]) {
    expect(existsSync(join(first, path))).toBe(false);
  }
  await writeFile(join(first, "demo/lots.csv"), "1 box");
  await mkdir(join(first, ".pakshi"));
  await writeFile(join(first, ".pakshi/runtime.json"), "{}");

  const next = join(folder.path, "next");
  await copyExample(source, next);
  expect(existsSync(join(next, ".pakshi/runtime.json"))).toBe(false);
  expect(await readFile(join(next, "demo/lots.csv"), "utf8")).toBe("12 boxes");
  expect(await readFile(join(original, "records"), "utf8")).toBe("private");
});
