import { execFile } from "node:child_process";
import { readFile, rm, stat, symlink, truncate } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import { it } from "vitest";

import { installStarter } from "../../../../scripts/copy-site.ts";
import { siteEnv, workspace } from "../dev-server";
import { createProject, openPage, projectFolder } from "../hosted";
import { releaseOn } from "./project";

const run = promisify(execFile);
const siteFile = "src/site.ts";
const lockfile = "lockfileVersion: '9.0'\n";

const git = async (...args: readonly string[]) => (await run("git", args)).stdout;

async function starterInWorkspace(name: string, permissions: readonly string[]) {
  const project = await createProject(name, [
    "Deploy to production",
    "Create previews",
    ...permissions,
  ]);
  const { computer, folder, write } = project;
  await installStarter(workspace, folder);
  await git("init", "--quiet", computer);
  await write(".gitignore", "drafts\nnode_modules/\n.cloudflare/\n");
  await write("../pnpm-lock.yaml", lockfile + "# workspace\n");
  await write("pnpm-lock.yaml", lockfile);
  const original = await readFile(join(folder, siteFile), "utf8");
  return { ...project, original };
}

it("saves the source of each release without secrets, and gets an earlier one back", async () => {
  const { page, cloud, computer, folder, write, pakshi, withKey, original } =
    await starterInWorkspace("hills", [
      "See, make and end deploy keys",
      "See releases",
      "See problems",
      "Download the source code",
    ]);
  await openPage(page, "Deploy keys");
  await page.getByRole("button", { name: "Make a key" }).click();
  await page.getByLabel("What it is for").fill("CI");
  await page.getByRole("dialog").getByRole("button", { name: "Make a key" }).click();
  const key = page.getByText(/^pakshi_key_/u);
  const deployKey = (await key.textContent()) ?? "";
  const ci = withKey(deployKey);

  await write("../.gitignore", "keys.json\n");
  await write(".env.example", "WEATHER_KEY=");
  await symlink("/etc/hostname", join(folder, "out"));
  await symlink("package.json", join(folder, "in"));
  // No rule of this site's own names most of these.
  const staying = [
    "keys.json",
    "drafts/a",
    ".dev.vars",
    ".env.live",
    "node_modules/a.js",
    "app/.env",
  ];
  for (const path of staying) await write(path, "nobody-may-see-this");

  // A repository that came from somebody else can name a program in its settings.
  const ran = join(computer, "ran");
  await git("-C", computer, "config", "core.fsmonitor", `touch ${ran};`);

  const approved = original.replace("My site", "Hill walks");
  expect((await pakshi("deploy")).answer).toContain("Its source is saved.");
  await git("-C", folder, "-c", "core.fsmonitor=false", "add", ".");
  // An earlier step of a CI can write a key into the folder. Nobody has committed that.
  await write("credentials.json", "nobody-may-see-this");
  await write(siteFile, approved);
  await run(process.execPath, ["--run", "build"], {
    cwd: folder,
    env: { ...siteEnv, PAKSHI_DEPLOY_KEY: deployKey },
  });
  await write(siteFile, original.replace("My site", "Next weekend"));
  await write("pnpm-lock.yaml", lockfile + "# later\n");
  expect((await ci("deploy", "--prebuilt")).answer).toContain("Its source is saved.");
  await rm(join(folder, "credentials.json"));
  await write("untracked.txt", "local notes");
  const deployed = JSON.parse((await pakshi("deploy", "--json")).answer);
  expect(deployed.commit).toMatch(/^[a-f0-9]{40}$/u);
  const repeated = await pakshi("preview", "--prebuilt", "--json");
  expect(JSON.parse(repeated.answer).commit).toBe(deployed.commit);
  const untracked = await ci("preview", "--prebuilt", "--json");
  expect(JSON.parse(untracked.answer)).toMatchObject({
    commit: null,
    sourceProblem: expect.any(String),
  });
  await write(".cloudflare/output/v1/workers/default/assets/change.txt", "after compilation");
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow("different project or build");
  const changed = await pakshi("preview", "--prebuilt", "--json");
  expect(JSON.parse(changed.answer)).toMatchObject({
    commit: null,
    sourceProblem: expect.any(String),
  });
  await expect(stat(ran)).rejects.toThrow("ENOENT");

  await page.keyboard.press("Escape");
  await openPage(page, "Releases");
  await expect(releaseOn(page, 3)).toContainText("Online now");
  await expect(releaseOn(page, 2)).toContainText(/src\/site\.ts.+key CI/u);

  const broken = {
    level: "error",
    what: "A handler failed",
    request: "77aa",
    handler: "job:tidy",
    error: "TypeError",
    message: "The list of rooms is empty.",
  };
  const [worker = ""] = cloud.account.namesIn("sites");
  const lost = { worker, namespace: "sites", source: broken };
  cloud.account.logs.push(
    { at: Date.now() - 60_000, ...lost },
    { at: Date.now() - 1_000, ...lost },
  );
  expect((await pakshi("failures")).answer).toContain("The list of rooms is empty.");
  await openPage(page, "Problems");
  await expect(page.getByText("2 times")).toBeVisible();
  await page.getByRole("button", { name: "Show all of it" }).click();
  await expect(page.getByRole("dialog")).toContainText("TypeError");
  await page.keyboard.press("Escape");

  await openPage(page, "Settings");
  await page.getByRole("button", { name: "Change the number" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Receipts and other notices in a day").fill("3000");
  await dialog.getByRole("button", { name: "Change the number" }).click();
  await expect(page.getByText("This site may send 3,000 receipts")).toBeVisible();
  await openPage(page, "All sites");
  await openPage(page, "Installation");
  await expect(page.getByText("3,000 a day")).toBeVisible();

  const pulled = join(computer, "hills-2");
  const { answer } = await pakshi("pull", "hills", pulled, "--release", "2");
  expect(answer).toContain("links that lead out of the folder: out.");
  expect(await readFile(join(pulled, siteFile), "utf8")).toBe(approved);
  expect(await readFile(join(pulled, "pnpm-lock.yaml"), "utf8")).toBe(lockfile);
  const files = (await git("-C", pulled, "ls-files")).trim().split("\n");
  expect(files).toEqual(
    expect.arrayContaining([".env.example", "in", "out", "package.json", "vite.config.ts"]),
  );
  for (const path of [...staying, "credentials.json"]) expect(files).not.toContain(path);
  const fresh = await projectFolder(cloud, "hills", page.context());
  const latest = join(fresh.computer, "latest");
  const source = await fresh.pakshi("pull", "hills", latest, "--release", "3", "--json");
  expect(JSON.parse(source.answer)).toMatchObject({
    origin: cloud.address,
    cloud: "hills",
    release: 3,
    isLive: true,
    commit: deployed.commit,
  });
  expect(JSON.parse(await readFile(join(latest, "pakshi.json"), "utf8"))).toEqual({
    origin: cloud.address,
    cloud: "hills",
  });
  expect(await readFile(join(latest, "pnpm-lock.yaml"), "utf8")).toBe(lockfile + "# later\n");
  expect(await readFile(join(latest, siteFile), "utf8")).toBe(
    original.replace("My site", "Next weekend"),
  );
  expect((await git("-C", latest, "rev-parse", "HEAD")).trim()).toBe(deployed.commit);
  expect(await git("-C", latest, "status", "--porcelain")).toBe("");
  expect((await git("-C", latest, "log", "--format=%s")).trim().split("\n")).toHaveLength(3);
  expect((await git("-C", latest, "rev-parse", "--is-shallow-repository")).trim()).toBe("false");
}, 120_000);

it("allows previews but keeps the project offline until its source can be saved", async () => {
  const { computer, folder, write, pakshi, original } = await starterInWorkspace("cliffs", []);
  await write("../shared/name.ts", 'export const name = "Weekend walks";');
  await write(
    "../shared/package.json",
    JSON.stringify({ name: "walks", version: "1.0.0", exports: "./name.ts" }),
  );
  const manifest = JSON.parse(await readFile(join(folder, "package.json"), "utf8"));
  manifest.dependencies.walks = "1.0.0";
  await write("package.json", JSON.stringify(manifest));
  await symlink(join(computer, "shared"), join(folder, "node_modules/walks"));
  await write(siteFile, `import { name } from "walks";\n${original.replace('"My site"', "name")}`);
  const sibling = await pakshi("preview", "--json");
  expect(JSON.parse(sibling.answer)).toMatchObject({
    commit: null,
    sourceProblem: expect.stringContaining("../shared/name.ts"),
  });
  await write(siteFile, original);
  await rm(join(folder, "pnpm-lock.yaml"));
  const parent = await pakshi("preview", "--json");
  expect(JSON.parse(parent.answer)).toMatchObject({
    commit: null,
    sourceProblem: expect.stringContaining("../pnpm-lock.yaml"),
  });

  await write("pnpm-lock.yaml", lockfile);
  await write("film.mp4", "");
  await truncate(join(folder, "film.mp4"), 40 * 1024 * 1024);
  await expect(pakshi("deploy")).rejects.toThrow(/film\.mp4 has 40 MB.*again/u);
  expect(JSON.parse((await pakshi("status", "--json")).answer).live).toBeNull();
  await rm(join(folder, "film.mp4"));
  expect((await pakshi("deploy")).answer).toContain("Release 1 is live");
}, 120_000);

it("refuses prebuilt output without a saved destination even when the folder is linked", async () => {
  const { folder, write, pakshi } = await starterInWorkspace("ridge", []);
  await write(".gitignore", "pakshi.json\nnode_modules/\n.cloudflare/\n");
  await run(process.execPath, ["--run", "build"], { cwd: folder, env: siteEnv });
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow(/no pakshi\.json.*rebuild/iu);
  expect(JSON.parse((await pakshi("status", "--json")).answer).live).toBeNull();
}, 120_000);

it("refuses a prebuilt snapshot of the same project name on another console", async () => {
  const { folder, write, pakshi, cloud } = await starterInWorkspace("cliffs", ["See previews"]);
  await write(
    "pakshi.json",
    JSON.stringify({ origin: "https://elsewhere.example", cloud: "cliffs" }),
  );
  await run(process.execPath, ["--run", "build"], { cwd: folder, env: siteEnv });
  await write("pakshi.json", JSON.stringify({ origin: cloud.address, cloud: "cliffs" }));
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow("Rebuild for cliffs");
  await expect(pakshi("preview", "--prebuilt")).rejects.toThrow("Rebuild for cliffs");
  const previews = await pakshi("preview", "--list", "--json");
  expect(JSON.parse(previews.answer)).toEqual({ previews: [] });
}, 120_000);
