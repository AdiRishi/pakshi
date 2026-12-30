import { execFile } from "node:child_process";
import { cp, mkdir, mkdtempDisposable, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { copySiteInto } from "../../../scripts/copy-site.ts";
import { siteEnv, startDevWithCleanup, workspace } from "./dev-server";

async function publish(cwd: string, headline: string) {
  await mkdir(join(cwd, "copy"), { recursive: true });
  await writeFile(join(cwd, "copy/home.json"), JSON.stringify({ fields: { headline } }));
  await promisify(execFile)(
    process.execPath,
    ["node_modules/@pakshi/cli/dist/index.js", "import", "home", "copy", "--local", "--publish"],
    { cwd, env: siteEnv },
  );
}

async function start(cleanup: AsyncDisposableStack, root: string) {
  const { address } = await startDevWithCleanup((stop) => cleanup.defer(stop), root);
  return async () => (await fetch(address)).text();
}

it("keeps published content through a move and isolates two running copies", async () => {
  await using folder = await mkdtempDisposable(join(workspace, "tooling/e2e/.site-"));
  const original = join(folder.path, "original");
  const moved = join(folder.path, "moved");
  const second = join(folder.path, "second");
  await copySiteInto(workspace, "examples/starter", "tooling/e2e", original);
  await copySiteInto(workspace, "examples/starter", "tooling/e2e", second);
  {
    await using cleanup = new AsyncDisposableStack();
    const home = await start(cleanup, original);
    await publish(original, "Summer workshops");
    expect(await home()).toContain("Summer workshops");
  }
  await rename(original, moved);
  await copySiteInto(workspace, "examples/starter", "tooling/e2e", original);
  {
    await using cleanup = new AsyncDisposableStack();
    const fresh = await start(cleanup, original);
    expect(await fresh()).toContain("Welcome");
  }
  await cp(join(moved, ".pakshi"), join(second, ".pakshi"), { recursive: true });

  await using cleanup = new AsyncDisposableStack();
  const [home, other] = await Promise.all([start(cleanup, moved), start(cleanup, second)]);
  expect(await home()).toContain("Summer workshops");
  expect(await other()).toContain("Summer workshops");
  await publish(second, "Winter workshops");
  expect(await other()).toContain("Winter workshops");
  expect(await home()).toContain("Summer workshops");
}, 90_000);
