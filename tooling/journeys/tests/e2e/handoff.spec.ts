import { execFile } from "node:child_process";
import { mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "@playwright/test";
import { decodeBuild } from "@repo/release-format";
import { restoreSource } from "@repo/site-build";

import { generate, launch } from "../installed-site.ts";

const run = promisify(execFile);

async function originalBuild() {
  await using directory = await mkdtempDisposable(join(tmpdir(), "pakshi-original-"));
  const createSite = await generate(directory.path);
  const cwd = await createSite("repairs");
  await mkdir(join(cwd, "lib"));
  await writeFile(join(cwd, "lib/shop.ts"), 'export const shop = "City Repairs";');
  await writeFile(
    join(cwd, "src/routes/shop.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";
     import { shop } from "../../lib/shop";
     export const Route = createFileRoute("/shop")({ component: () => <h1>{shop}</h1> });`,
  );
  await run("pnpm", ["build"], { cwd });
  const builds = join(cwd, ".pakshi/builds");
  const id = await readFile(join(builds, "current"), "utf8");
  return decodeBuild(await readFile(join(builds, id)));
}

test("another developer can rebuild a recovered site after the first checkout is gone", async ({
  page,
}) => {
  const build = await originalBuild();
  await using directory = await mkdtempDisposable(join(tmpdir(), "pakshi-handoff-"));
  const cwd = join(directory.path, "recovered");
  await restoreSource(build, cwd);
  await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd });
  await run("pnpm", ["check"], { cwd });
  expect(await readFile(join(cwd, ".pakshi/builds/current"), "utf8")).toBe(build.id);
  await using site = await launch(cwd, "--fresh", "--built");
  await page.goto(new URL("/shop", site.site).href);
  await expect(page.getByRole("heading", { name: "City Repairs" })).toBeVisible();
});
