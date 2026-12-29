import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { chromium } from "@playwright/test";
import { copySource } from "@repo/examples/copy";
import { onTestFinished } from "vitest";

import { siteEnv as env, startDev, workspace } from "./dev-server";

const run = promisify(execFile);

type Dependencies = Record<string, string>;

export async function openExample(
  folder: string,
  name: string,
  packed: Dependencies,
  files: Readonly<Record<string, string>> = {},
) {
  const source = join(workspace, "examples", name);
  const cwd = join(folder, name);
  await copySource(source, cwd);
  for (const [file, code] of Object.entries(files)) await writeFile(join(cwd, file), code);
  const path = join(cwd, "package.json");
  const manifest: { dependencies: Dependencies; devDependencies: Dependencies } = JSON.parse(
    await readFile(path, "utf8"),
  );
  for (const group of [manifest.dependencies, manifest.devDependencies]) {
    for (const dependency of Object.keys(group)) {
      const file = join(source, "node_modules", dependency, "package.json");
      const { version }: { version: string } = JSON.parse(await readFile(file, "utf8"));
      group[dependency] = packed[dependency] ?? version;
    }
  }
  await writeFile(path, JSON.stringify(manifest));
  await run("pnpm", ["install", "--prefer-offline", "--ignore-scripts"], { cwd, env });
  const dev = await startDev(cwd);
  const { stdout } = await run(
    process.execPath,
    [join(workspace, "tooling/examples/seed.ts"), dev.address, dev.studio],
    { cwd, env },
  );
  const { steps }: { steps: string[] } = JSON.parse(stdout);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ baseURL: dev.address });
  async function signIn(path: string, email: string) {
    await page.goto(path, { waitUntil: "networkidle" });
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a code" }).click();
    const sent = new RegExp(
      "Email to " + RegExp.escape(email) + "\\s+Subject: (\\d{4} \\d{4}) is your code",
      "u",
    );
    await dev.see(sent);
    await page.getByLabel("Code", { exact: true }).fill(sent.exec(dev.printed())?.[1] ?? "");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((url) => url.pathname !== path);
  }
  function invitation(part: string, role = "") {
    const link = steps
      .filter((step) => step.includes(role))
      .flatMap((step) => step.split(" "))
      .find((word) => word.startsWith("http:") && word.includes(part));
    if (!link) throw new Error("Missing invitation in the " + name + " walkthrough.");
    return link;
  }
  return { page, studio: dev.studio, signIn, invitation, browser };
}
