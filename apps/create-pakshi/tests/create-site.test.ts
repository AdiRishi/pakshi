import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { installPacked } from "@repo/packaging/packed-copy";
import { afterAll, beforeAll, expect, it } from "vitest";

let folder: string;
let packed: Awaited<ReturnType<typeof installPacked>>;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "create-pakshi-"));
  packed = await installPacked(resolve("."), []);
});
afterAll(async () => {
  await packed[Symbol.asyncDispose]();
  await rm(folder, { recursive: true });
});

const create = (...args: readonly string[]) =>
  spawnSync(process.execPath, [join(packed.installed, "index.js"), ...args, "--no-install"], {
    cwd: folder,
    encoding: "utf8",
  });

it("makes a site of its own, with versions that npm has and a .gitignore", async () => {
  const { status, stdout } = create("My Club", "--yes");
  expect(status).toBe(0);
  expect(stdout).toContain('cd "My Club"');

  const site = join(folder, "My Club");
  const manifest = await readFile(join(site, "package.json"), "utf8");
  expect(JSON.parse(manifest)).toMatchObject({
    name: "my-club",
    private: true,
    scripts: { test: expect.not.stringContaining("../") },
  });
  expect(manifest).not.toMatch(/catalog:|workspace:/u);
  expect(await readFile(join(site, ".gitignore"), "utf8")).toContain(".pakshi/");
  expect(await readdir(join(site, "src/routes"))).toEqual(["__root.tsx", "index.tsx"]);
});

it("leaves a folder with something in it alone", async () => {
  const taken = join(folder, "taken");
  await mkdir(taken);
  await writeFile(join(taken, "notes.txt"), "mine");
  const { status, stderr } = create("taken");
  expect(status).toBe(1);
  expect(stderr).toContain("isn't empty");
  expect(await readdir(taken)).toEqual(["notes.txt"]);
});
