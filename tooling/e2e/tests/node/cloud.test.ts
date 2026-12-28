import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { type Browser, type BrowserContext, chromium, expect, type Page } from "@playwright/test";
import { serveFakeCloud } from "@repo/cloud-projects/testing";
import { passOnCode } from "@repo/cloud-projects/testing/pass-on";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import { noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { it, onTestFinished } from "vitest";

import { copySite, copySiteInto, siteEnv, startDev, workspace } from "./dev-server";

const run = promisify(execFile);

/** The Cloud site on this computer, with an account of Cloudflare that isn't real. */
async function startCloudSite() {
  const cloud = await serveFakeCloud();
  onTestFinished(cloud.stop);
  const redirect = passOnCode({ to: cloud.address, domains: cloud.domains });
  const site = await copySite("cloud/site", "cloud/site");
  const secrets = Object.entries(cloud.secrets).map(([name, value]) => `${name}='${value}'\n`);
  await writeFile(join(site, ".dev.vars"), secrets.join(""));
  // On disk, because Vite looks there for the packages of a site before it starts.
  const platform = join(site, "src/platform.ts");
  const engine = `
import { standIn } from "@repo/cloud-engine/testing";
import { env as bindings } from "cloudflare:workers";
Object.assign(bindings, { ENGINE: standIn(${JSON.stringify(cloud.engine)}) });
`;
  await writeFile(platform, engine + (await readFile(platform, "utf8")));
  const config = `
import config from "./vite.config.ts";

const redirect = {
  name: "pass-on",
  transform: {
    filter: { id: /\\/src\\/site\\.ts$/ },
    handler: (code) => ({ code: ${JSON.stringify(redirect)} + code, map: null }),
  },
};
export default { ...config, plugins: [...config.plugins, redirect] };
`;
  await writeFile(join(site, "redirected.config.ts"), config);
  const dev = await startDev(site, "--config", "redirected.config.ts");
  return { ...dev, account: cloud.account, redirect };
}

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

async function installStarter(folder: string) {
  await copySiteInto("apps/create-pakshi/dist/template", "examples/starter", folder);
  const installed = join(folder, "node_modules/pakshi");
  await rm(installed);
  await cp(join(workspace, "packages/pakshi/dist"), installed, { recursive: true });
  await symlink(join(workspace, "packages/pakshi/node_modules"), join(installed, "node_modules"));
}

/** The folder of somebody's website, whose build is there already, and the command in it. */
async function openFolder(cloud: string, redirect: string) {
  const computer = await mkdtemp(join(tmpdir(), "pakshi-e2e-"));
  onTestFinished(() => rm(computer, { recursive: true }));
  const folder = join(computer, "site");
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  };
  await write("../redirect.mjs", redirect);
  await write(
    "package.json",
    JSON.stringify({ scripts: { build: "true" }, dependencies: { pakshi: "1.0.0" } }),
  );
  const build = ".cloudflare/output/v1";
  await write(`${build}/definition.json`, JSON.stringify(definition));
  await write(`${build}/${addedModulesFile}`, noAddedModules);
  const worker = { compatibilityDate: "2026-12-01", manifest: { mainModule: "index.js" } };
  await write(`${build}/workers/default/worker.config.json`, JSON.stringify(worker));
  await write(`${build}/workers/default/assets/walks.txt`, "Up the hill");
  const runPakshi = async (
    args: readonly string[],
    env: { readonly PAKSHI_DEPLOY_KEY?: string },
  ) => {
    const { stdout, stderr } = await run(
      process.execPath,
      [
        "--import",
        join(computer, "redirect.mjs"),
        join(workspace, "apps/cli/dist/index.js"),
        ...args,
      ],
      {
        cwd: folder,
        env: { ...siteEnv, ...env, PAKSHI_CLOUD: cloud, XDG_CONFIG_HOME: computer },
      },
    );
    return { answer: stdout, steps: stderr };
  };
  const pakshi = (...args: readonly string[]) => runPakshi(args, {});
  return {
    folder,
    computer,
    write,
    writeDefinition: (site: SiteDefinition) =>
      write(`${build}/definition.json`, JSON.stringify(site)),
    /** Changes what the home page says. */
    writePage: (page: string) => write(`${build}/workers/default/bundle/index.js`, page),
    pakshi,
    /** The same command as a CI runs it. */
    withKey:
      (key: string) =>
      (...args: readonly string[]) =>
        runPakshi(args, { PAKSHI_DEPLOY_KEY: key }),
  };
}

type CloudSite = Awaited<ReturnType<typeof startCloudSite>>;

async function pressAndConfirm(page: Page, name: string, role: "button" | "menuitem" = "button") {
  await page.getByRole(role, { name }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name }).click();
}

/** The part of a site's page that says what visitors get. */
const productionOn = (page: Page) => page.getByRole("group", { name: "Production" });
const releaseOn = (page: Page, number: number) =>
  page.getByRole("listitem").filter({ hasText: `Release ${number}` });

const openPage = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name, exact: true }).click();

async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Signs somebody in with the code that the printed email has. */
async function signIn(page: Page, { see, printed }: CloudSite, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await see(new RegExp(`Email to ${RegExp.escape(email)}[\\s\\S]+\\d{4} \\d{4} is your code`, "u"));
  const sent = [...printed().matchAll(/(\d{4} \d{4}) is your code/gu)].at(-1);
  await page.getByLabel("Code").fill(sent?.[1] ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function makeSite(page: Page, address: string, name: string, visitors: string) {
  await page.goto(`${address}/sites/new`);
  await page.getByLabel("Name").fill(name);
  await choose(page, "Where are most of its visitors?", visitors);
  await page.getByRole("button", { name: "Make the site" }).click();
  await expect(page.getByText("Not online yet")).toBeVisible();
}

/** Opens a new installation as its first administrator, who makes a site. */
async function begin(browser: Browser, cloud: CloudSite, name: string) {
  const person = await browser.newContext();
  const page = await person.newPage();
  await page.goto(`${cloud.address}/sites`);
  await signIn(page, cloud, "ada@acme.example");
  await expect(page.getByText("No site here yet")).toBeVisible();
  await makeSite(page, cloud.address, name, "Africa");
  return { person, page };
}

/** Lets the command on a computer act for somebody, as they do on the page. */
async function connect(person: BrowserContext, { pakshi }: Awaited<ReturnType<typeof openFolder>>) {
  const { answer } = await pakshi("login", "--json");
  const page = await person.newPage();
  await page.goto(JSON.parse(answer).url);
  await page.getByRole("button", { name: "Let it in and show the code" }).click();
  await pakshi("login", (await page.locator("p output").textContent()) ?? "");
  return page;
}

it("takes somebody from an invitation to a site online, lets them look after it, and moves its data", async () => {
  const cloud = await startCloudSite();
  const { address, see, account, redirect } = cloud;
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const { person, page } = await begin(browser, cloud, "walks");
  const site = await openFolder(address, redirect);
  const { computer, folder, write, writeDefinition, writePage, pakshi } = site;
  await connect(person, site);
  expect((await stat(join(computer, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  await writePage("Up the hill");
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
  await expect(productionOn(page)).toContainText(/Release\s*3/u);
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
  await installStarter(folder);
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

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  await page.goto(`${address}/sites/nothing-here`);
  await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();
  await openPage(page, "Teams");
  await page.getByRole("button", { name: "New team" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Clients");
  await page.getByRole("button", { name: "Make the team" }).click();
  await expect(page.getByRole("heading", { name: "Clients" })).toBeVisible();
  await page.goto(`${address}/people`);
  await page.getByRole("button", { name: "Invite somebody" }).click();
  await page.getByLabel("Email address").fill("ravi@elsewhere.example");
  await choose(page, "Team", "Clients");
  await page.getByRole("dialog").getByRole("button", { name: "Invite" }).click();
  await see(/Email to ravi@elsewhere\.example[\s\S]+added you to the team Clients/u);

  const { answer: moved } = await pakshi("transfer", "Clients", "--confirm", "walks");
  expect(moved).toContain("walks is in the team Clients now");
  const ravi = await (await browser.newContext()).newPage();
  await ravi.goto(`${address}/sites/walks`);
  await signIn(ravi, cloud, "ravi@elsewhere.example");
  await expect(ravi.getByRole("heading", { name: "walks", level: 1 })).toBeVisible();

  await page.goto(`${address}/people`);
  await page.getByRole("link", { name: "ravi@elsewhere.example" }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from Example Organization" }).click();
  await page.getByRole("button", { name: "Remove from Example Organization" }).click();
  await expect(page.getByText("By ada@acme.example")).toBeVisible();
  await ravi.reload();
  await expect(
    ravi.getByRole("heading", { name: "The sites of Example Organization" }),
  ).toBeVisible();
}, 180_000);

it("saves the source of each release without secrets, and gets an earlier one back", async () => {
  const cloud = await startCloudSite();
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const { person, page } = await begin(browser, cloud, "hills");
  const site = await openFolder(cloud.address, cloud.redirect);
  const { computer, folder, write, pakshi, withKey } = site;
  await installStarter(folder);
  await connect(person, site);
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
  await expect(page.getByText("3,000 in a day")).toBeVisible();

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
