import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, test } from "vitest";

function createSite(cwd: string) {
  return spawnSync(process.execPath, [resolve("dist/index.js"), ".", "--no-install"], {
    cwd,
    encoding: "utf8",
  });
}

test("creating a site in the current directory keeps local data out of Git", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "create-pakshi-"));

  const result = createSite(directory.path);

  expect(result.status).toBe(0);
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: directory.path, encoding: "utf8" }).stdout;
  git("init");
  const local = [".dev.vars", ".dev.vars.production", ".env", ".pakshi/data"];
  expect(
    git("check-ignore", ...local)
      .trim()
      .split("\n"),
  ).toEqual(local);
});

test("creating a site leaves a nonempty directory untouched", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "create-pakshi-"));
  const file = join(directory.path, ".gitignore");
  writeFileSync(file, "important\n");

  const result = createSite(directory.path);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("not empty");
  expect(readdirSync(directory.path)).toEqual([".gitignore"]);
  expect(readFileSync(file, "utf8")).toBe("important\n");
});
