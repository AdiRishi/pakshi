import { execFile } from "node:child_process";
import { readFile, rm, stat, symlink, truncate } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type Page } from "@playwright/test";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import { noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { it } from "vitest";

import { installStarter } from "../../../scripts/copy-site.ts";
import { siteEnv, workspace } from "../../node/dev-server";
import { createProject, makeSite, openPage } from "../../node/hosted";

const run = promisify(execFile);

const definition: SiteDefinition = {
  format: siteFormat,
  name: "Walks",
  timeZone: "UTC",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const build = ".cloudflare/output/v1";
async function prebuiltProject() {
  const site = await createProject("walks");
  const { write } = site;
  await write(
    "package.json",
    JSON.stringify({ scripts: { build: "true" }, dependencies: { pakshi: "1.0.0" } }),
  );
  await write(`${build}/definition.json`, JSON.stringify(definition));
  await write(`${build}/${addedModulesFile}`, noAddedModules);
  const worker = { compatibilityDate: "2026-12-01", manifest: { mainModule: "index.js" } };
  await write(`${build}/workers/default/worker.config.json`, JSON.stringify(worker));
  await write(`${build}/workers/default/assets/walks.txt`, "Up the hill");
  const writePage = (page: string) => write(`${build}/workers/default/bundle/index.js`, page);
  await writePage("Up the hill");
  return {
    ...site,
    writePage,
    writeDefinition: (site: SiteDefinition) =>
      write(`${build}/definition.json`, JSON.stringify(site)),
  };
}

async function pressAndConfirm(page: Page, name: string, role: "button" | "menuitem" = "button") {
  await page.getByRole(role, { name }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name }).click();
}

/** The part of a site's page that says what visitors get. */
const productionOn = (page: Page) => page.getByRole("group", { name: "Production" });
const releaseOn = (page: Page, number: number) =>
  page.getByRole("listitem").filter({ hasText: `Release ${number}` });

it("promotes the reviewed preview and rolls back to the previous live page", async () => {
  const {
    page,
    computer,
    writeDefinition,
    writePage,
    pakshi,
    cloud: { account },
  } = await prebuiltProject();
  expect((await stat(join(computer, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await writeDefinition({ ...definition, collections: { notes: { made: "records", fields: {} } } });
  const first = await pakshi("deploy", "--prebuilt");
  expect(first.answer).toContain("Release 1 is live at https://walks.sites.example");
  expect(first.answer).toMatch(/https:\/\/walks--studio\.sites\.example\/studio\//u);
  expect(first.steps).toContain("Uploading");
  expect(first.answer).toContain("Its source isn't saved.");
  await writeDefinition(definition);
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow(
    /notes, in 1 entry[\s\S]+`npx pakshi deploy --prebuilt --confirm walks`/u,
  );
  // As a window does when somebody comes back to it.
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);

  const pageOf = async (name = "walks") => (await account.visit(name).json()).page;
  await writePage("Down the hill");
  const { address: shown } = JSON.parse((await pakshi("preview", "--prebuilt", "--json")).answer);
  const { hostname } = new URL(shown);
  expect([await pageOf(hostname.split(".")[0]), await pageOf()]).toEqual([
    "Down the hill",
    "Up the hill",
  ]);
  await comeBack();
  await expect(page.getByRole("link", { name: hostname })).toBeVisible();
  await page.getByRole("button", { name: "Publish this build" }).click();
  const review = page.getByRole("dialog");
  await expect(review).toContainText("Release 1, build");
  await review.getByRole("button", { name: "Publish this build" }).click();
  await expect(review).toBeHidden({ timeout: 20_000 });
  await expect(productionOn(page)).toContainText(/Release\s*2/u);
  expect(await pageOf()).toBe("Down the hill");
  await page.getByRole("button", { name: /More for Build/u }).click();
  await pressAndConfirm(page, "End the preview", "menuitem");
  await expect(page.getByRole("link", { name: hostname })).toBeHidden();
  expect(account.visit(hostname.split(".")[0] ?? "").status).toBe(404);
  const { answer: back } = await pakshi("rollback");
  expect(back).toContain("What was release 1 is live again");
  expect(await pageOf()).toBe("Up the hill");
  expect(back).toContain("Pakshi Cloud has none");
  expect((await pakshi("status")).answer).toMatch(
    /Release 3 of walks is live[\s\S]+near visitors in Africa[\s\S]+ 2 {2}went live/u,
  );
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*3/u);
  await expect(pakshi("pull", "walks", join(computer, "walks-3"))).rejects.toThrow("wasn't saved");

  // The releases say what changed and who did it, and somebody can go back to each.
  await openPage(page, "Releases");
  await expect(releaseOn(page, 2)).toContainText("ada@acme.example");
  await expect(releaseOn(page, 3)).toContainText("Online now");
  await expect(page.getByText("Online now")).toHaveCount(1);
}, 120_000);

it("recovers an offline site and restores its earlier records in another project", async () => {
  const {
    page,
    computer,
    folder,
    write,
    pakshi,
    cloud: { address, account },
  } = await prebuiltProject();
  await pakshi("deploy", "--prebuilt");
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  await openPage(page, "Secrets");
  // The page refreshes itself, and a lost request takes nothing away from somebody who types.
  await page.getByRole("button", { name: "Save a secret" }).click();
  await page.getByLabel("Name").fill("WEATHER_KEY");
  await page.route(/_serverFn/u, (route) => route.abort());
  await comeBack();
  await expect(page.getByText("This page couldn't be refreshed")).toBeAttached();
  await expect(page.getByLabel("Name")).toHaveValue("WEATHER_KEY");
  await page.unroute(/_serverFn/u);
  await comeBack();
  await expect(page.getByText("This page couldn't be refreshed")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button").last().click();

  await openPage(page, "Domains");
  await page.getByRole("button", { name: "Add a domain" }).click();
  await page.getByLabel("Domain", { exact: true }).fill("www.walks.example");
  // The button works, and then the connection is lost. The page stays, and shows the domain by itself.
  await page.route(/_serverFn/u, (route) =>
    route.request().method() === "GET" ? route.abort() : route.continue(),
  );
  await page.getByRole("dialog").getByRole("button", { name: "Add a domain" }).click();
  await expect(page.getByText("This page couldn't be refreshed")).toBeVisible();
  await page.unroute(/_serverFn/u);
  await expect(page.getByText("_pakshi.www.walks.example").first()).toBeVisible();
  expect((await pakshi("domain", "list")).answer).toContain(
    "https://www.walks.example (doesn't show the site yet)",
  );

  expect((await pakshi("destroy", "--confirm", "walks")).answer).toContain("walks is offline");
  expect(account.visit("walks").ok).toBe(false);
  await openPage(page, "Overview");
  await pressAndConfirm(page, "Bring it back");
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  const databaseOf = (id: number) => {
    const found = [...account.databases.values()][id];
    if (!found) throw new Error(`There is no database ${id}.`);
    return found;
  };
  await expect
    .poll(async () => (await pakshi("status")).answer, { timeout: 20_000 })
    .not.toContain("happening now");
  const renewed = await pakshi("secret", "renew", "--confirm", "walks");
  expect(renewed.answer).toContain("Everybody has to sign in again");
  const database = databaseOf(0);
  const { sql, live } = database;
  fillShop(sql, account.files, 20, definition, [...account.buckets].at(-1));
  // As the Runtime writes down the live release. The fake one has no table for it.
  sql
    .prepare("INSERT INTO pakshi_releases VALUES (?, ?, 0, 0, NULL)")
    .run(live, JSON.stringify(definition));
  const records = contentOf(sql);
  const earlier = "2026-12-25T09:00:00.000Z";
  noteState(database, Date.parse(earlier));
  doBusiness(sql, 1);
  const rewound = await pakshi("rewind", earlier, "--confirm", "walks");
  expect(contentOf(sql)).toBe(records);
  expect(rewound.answer).toMatch(/npx pakshi rewind 20\S+Z/u);
  await comeBack();
  await expect(page.getByText("The records were taken back")).toBeVisible();

  const copy = join(folder, "copy");
  expect((await pakshi("backup", copy)).answer).toContain("has the records of walks");
  await makeSite(page, address, "hills", "The United Kingdom, and the rest of Western Europe");
  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  expect((await pakshi("deploy", "--dry-run")).answer).toContain("- Put hills online");
  await installStarter(workspace, folder);
  expect((await pakshi("restore", copy)).answer).toContain(
    "https://hills.sites.example has the records and files",
  );
  expect(contentOf(databaseOf(1).sql)).toBe(records);
  const pulled = join(computer, "hills");
  await pakshi("pull", "hills", pulled);
  await expect(stat(join(pulled, "copy"))).rejects.toThrow("ENOENT");
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  await expect(page.getByText("npx @pakshi/cli pull hills")).toBeVisible();

  await page.goto(`${address}/sites/nothing-here`);
  await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();
}, 180_000);

it("saves the source of each release without secrets, and gets an earlier one back", async () => {
  const { page, cloud, computer, folder, write, pakshi, withKey } = await createProject("hills");
  await installStarter(workspace, folder);
  await openPage(page, "Deploy keys");
  await page.getByRole("button", { name: "Make a key" }).click();
  await page.getByLabel("What it is for").fill("CI");
  await page.getByRole("dialog").getByRole("button", { name: "Make a key" }).click();
  const key = page.getByText(/^pakshi_key_/u);
  const deployKey = (await key.textContent()) ?? "";
  const ci = withKey(deployKey);

  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  // The site is a part of a larger repository, which has a rule of its own.
  const git = async (...args: readonly string[]) => (await run("git", args)).stdout;
  await git("init", "--quiet", computer);
  await write("../.gitignore", "keys.json\n");
  await write(".gitignore", "drafts\nnode_modules/\n.cloudflare/\n");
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

  const siteFile = "src/site.ts";
  const original = await readFile(join(folder, siteFile), "utf8");
  const approved = original.replace("My site", "Hill walks");
  const lockfile = "lockfileVersion: '9.0'\n";
  await write("../pnpm-lock.yaml", lockfile + "# workspace\n");
  await write("pnpm-lock.yaml", lockfile);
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
  const changed = await pakshi("preview", "--prebuilt", "--json");
  expect(JSON.parse(changed.answer)).toMatchObject({
    commit: null,
    sourceProblem: expect.any(String),
  });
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
  const latest = join(computer, "latest");
  await pakshi("pull", "hills", latest);
  expect((await git("-C", latest, "log", "--format=%s")).trim().split("\n")).toHaveLength(3);
  expect((await git("-C", latest, "rev-parse", "--is-shallow-repository")).trim()).toBe("false");

  // The site matters more than the copy of its source. In another project, because one can have
  // three deployments a minute.
  await makeSite(
    page,
    cloud.address,
    "cliffs",
    "The United Kingdom, and the rest of Western Europe",
  );
  await write("pakshi.json", JSON.stringify({ cloud: "cliffs" }));
  await write("film.mp4", "");
  await truncate(join(folder, "film.mp4"), 40 * 1024 * 1024);
  expect((await pakshi("deploy")).answer).toMatch(
    /Release 1 is live[\s\S]+Its source isn't saved[\s\S]+film\.mp4 has 40 MB/u,
  );
}, 120_000);
