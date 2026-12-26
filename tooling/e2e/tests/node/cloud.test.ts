import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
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

import { copySite, startDev, workspace } from "./dev-server";

const run = promisify(execFile);

/** The Cloud site on this computer, with an account of Cloudflare that isn't real. */
async function startCloudSite() {
  const cloud = await serveFakeCloud();
  onTestFinished(cloud.stop);
  const redirect = passOnCode({ to: cloud.address, domains: cloud.domains });
  const site = await copySite("cloud/site", "cloud/site");
  const secrets = Object.entries(cloud.secrets).map(([name, value]) => `${name}='${value}'\n`);
  await writeFile(join(site, ".dev.vars"), secrets.join(""));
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
        env: { ...process.env, ...env, PAKSHI_CLOUD: cloud, XDG_CONFIG_HOME: computer },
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

/**
 * `vite dev` takes a stylesheet of its own out while a page wakes up. Everything jumps then, and a click
 * that began on a button ends beside it. A built site has none.
 */
async function makeProject(page: Page, name: string, visitors: string) {
  await page.getByLabel("Name").waitFor();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Where are most of its visitors?").selectOption(visitors);
  await page.getByRole("button", { name: "Make the project" }).click();
  await expect(page.getByText("Not online yet")).toBeVisible();
}

/** Invites somebody as the operator, signs them in, and lets them make a project. */
async function invite(
  browser: Browser,
  { address, studio, see, printed }: CloudSite,
  name: string,
) {
  const operator = await browser.newPage();
  await operator.goto(studio);
  await operator.getByRole("link", { name: "People" }).first().click();
  await operator.getByRole("link", { name: "New person" }).first().click();
  await operator.getByRole("textbox", { name: "Email" }).fill("asha@example.com");
  await operator.getByRole("button", { name: "Add and invite" }).click();
  await see(/Email to asha@example\.com/u);

  const person = await browser.newContext();
  const page = await person.newPage();
  await page.goto(`${address}/projects`);
  const signIn = page.frameLocator("iframe");
  await signIn.getByLabel("Email address").fill("asha@example.com");
  await signIn.getByRole("button", { name: "Email me a code" }).click();
  await see(/\d{4} \d{4} is your code/u);
  const [, code = ""] = /(\d{4} \d{4}) is your code/u.exec(printed()) ?? [];
  await signIn.getByLabel("Code").fill(code);
  await signIn.getByRole("button").first().click();
  await makeProject(page, name, "Africa");
  return { person, page };
}

/** Lets the command on a computer act for somebody, as they do on the page. */
async function connect(person: BrowserContext, { pakshi }: Awaited<ReturnType<typeof openFolder>>) {
  const { answer } = await pakshi("login", "--json");
  const page = await person.newPage();
  await page.goto(JSON.parse(answer).url);
  await page.getByRole("button", { name: "Let it in" }).click();
  await pakshi("login", (await page.locator("output").textContent()) ?? "");
  return page;
}

it("takes somebody from an invitation to a site online, lets them look after it, and moves its data", async () => {
  const cloud = await startCloudSite();
  const { address, see, printed, account, redirect } = cloud;
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const { person, page } = await invite(browser, cloud, "walks");
  const site = await openFolder(address, redirect);
  const { computer, folder, write, writeDefinition, writePage, pakshi } = site;
  const terminal = await connect(person, site);
  expect((await stat(join(computer, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  await writePage("Up the hill");
  await writeDefinition({ ...definition, collections: { notes: { made: "records", fields: {} } } });
  const first = await pakshi("deploy", "--prebuilt");
  expect(first.answer).toContain("Release 1 is live at https://walks.sites.example");
  expect(first.answer).toMatch(/https:\/\/walks\.studio\.example\/studio\//u);
  expect(first.steps).toContain("Uploading");
  expect(first.answer).toMatch(
    /Its source is saved\.[\s\S]+These stay on this computer: \.dev\.vars/u,
  );
  await writeDefinition(definition);
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow(
    /notes, in 1 entry[\s\S]+`npx pakshi deploy --prebuilt --confirm walks`/u,
  );
  // As a window does when somebody comes back to it.
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(page.getByText("Release 1 has been online")).toBeVisible();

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
  await page.getByRole("button", { name: "Put it online" }).click();
  await expect(page.getByText("Release 3 has been online")).toBeVisible();
  expect(await pageOf()).toBe("Down the hill");
  await page.getByRole("button", { name: "End it" }).click();
  await expect(page.getByRole("link", { name: hostname })).toBeHidden();
  expect(account.visit(hostname.split(".")[0] ?? "").status).toBe(404);
  const { answer: back } = await pakshi("rollback");
  expect(back).toContain("What was release 1 is live again");
  expect(await pageOf()).toBe("Up the hill");
  expect(back).toContain("`npx pakshi pull walks ../walks-4 --release 4`");
  expect((await pakshi("status")).answer).toMatch(
    /Release 4 of walks is live[\s\S]+near visitors in Africa[\s\S]+ 3 {2}went live/u,
  );
  await comeBack();
  await expect(page.getByText("Release 4 has been online")).toBeVisible();
  await expect(page.getByText("npx @pakshi/cli pull walks")).toBeVisible();

  await page.getByRole("link", { name: "People" }).click();
  await page.getByLabel("Email address").fill("ravi@example.com");
  await page.getByRole("button", { name: "Invite" }).click();
  await see(/Email to ravi@example\.com[\s\S]+invited you to the project walks/u);
  await expect(page.getByRole("combobox", { name: "Role of ravi@example.com" })).toHaveValue(
    "developer",
  );

  await page.getByRole("link", { name: "Domains" }).click();
  await page.getByLabel("Add a domain of your own").fill("www.walks.example");
  await page.getByRole("button", { name: "Add the domain" }).click();
  await expect(page.getByText("_pakshi.www.walks.example")).toBeVisible();
  expect((await pakshi("domain", "list")).answer).toContain(
    "https://www.walks.example (doesn't show the site yet)",
  );

  expect((await pakshi("destroy", "--confirm", "walks")).answer).toContain("walks is offline");
  expect(account.visit("walks").ok).toBe(false);
  await page.getByRole("link", { name: "Status" }).click();
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect(page.getByText("Release 4 has been online")).toBeVisible();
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
  fillShop(sql, account.files, 20, definition);
  // As the Runtime writes down the live release. The fake one has no table for it.
  sql
    .prepare("INSERT INTO pakshi_releases VALUES (?, ?, 0, 0)")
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

  // In the folder of the site, where its source is saved from.
  const copy = join(folder, "copy");
  expect((await pakshi("backup", copy)).answer).toContain("has the records of walks");
  await page.goto(`${address}/projects`);
  await makeProject(page, "hills", "Western Europe");
  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  expect((await pakshi("deploy", "--dry-run")).answer).toContain("- Put hills online");
  expect((await pakshi("restore", copy)).answer).toContain(
    "https://hills.sites.example has the records and files",
  );
  expect(contentOf(databaseOf(1).sql)).toBe(records);
  const pulled = join(computer, "hills");
  await pakshi("pull", "hills", pulled);
  await expect(stat(join(pulled, "copy"))).rejects.toThrow("ENOENT");
  await comeBack();
  await expect(page.getByText("Release 1 has been online")).toBeVisible();

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  const { answer: offered } = await pakshi("transfer", "owner@walks.example", "--confirm", "walks");
  const [link = ""] = /http\S+\/take/u.exec(offered) ?? [];
  const owner = await (await browser.newContext()).newPage();
  await owner.goto(link);
  const door = owner.frameLocator("iframe");
  await door.getByLabel("Email address").fill("owner@walks.example");
  await door.getByRole("button", { name: "Email me a code" }).click();
  await see(/Email to owner@walks\.example[\s\S]+\d{4} \d{4} is your code/u);
  const sent = [...printed().matchAll(/(\d{4} \d{4}) is your code/gu)].at(-1);
  await door.getByLabel("Code").fill(sent?.[1] ?? "");
  await door.getByRole("button").first().click();
  await owner.getByLabel("Keep asha@example.com").waitFor();
  await owner.getByRole("button", { name: "Take over walks" }).click();
  await expect(owner.getByText("walks is yours")).toBeVisible();
  await owner.getByRole("button", { name: "Become an owner" }).click();
  await expect(owner.getByRole("link", { name: "Open Studio" })).toBeVisible();
  await expect(pakshi("status")).rejects.toThrow("You have no project");
  await terminal.goto(link);
  await expect(terminal.getByText("Nobody offers you this project")).toBeVisible();
}, 120_000);

it("saves the source of each release without secrets, and gets an earlier one back", async () => {
  const cloud = await startCloudSite();
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const { person, page } = await invite(browser, cloud, "hills");
  const site = await openFolder(cloud.address, cloud.redirect);
  const { computer, folder, write, writePage, pakshi, withKey } = site;
  await connect(person, site);
  await page.getByRole("link", { name: "Keys" }).click();
  await page.getByLabel("New key for").fill("CI");
  await page.getByRole("button", { name: "Make a key" }).click();
  const ci = withKey((await page.locator("output code").first().textContent()) ?? "");

  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  // The site is a part of a larger repository, which has a rule of its own.
  const git = async (...args: readonly string[]) => (await run("git", args)).stdout;
  await git("init", "--quiet", computer);
  await write("../.gitignore", "keys.json\n");
  await write(".gitignore", "drafts\n");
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

  const deploy = async (release: number, command = pakshi) => {
    await writePage(`Hill ${release}`);
    await write("src/site.ts", `// ${release}`);
    expect((await command("deploy", "--prebuilt")).answer).toContain("Its source is saved.");
  };
  await deploy(1);
  await git("-C", folder, "-c", "core.fsmonitor=false", "add", ".");
  // An earlier step of a CI can write a key into the folder. Nobody has committed that.
  await write("credentials.json", "nobody-may-see-this");
  await deploy(2, ci);
  await rm(join(folder, "credentials.json"));
  await deploy(3);
  await expect(stat(ran)).rejects.toThrow("ENOENT");

  const pulled = join(computer, "hills-2");
  const { answer } = await pakshi("pull", "hills", pulled, "--release", "2");
  expect(answer).toContain("links that lead out of the folder: out.");
  expect(await readFile(join(pulled, "src/site.ts"), "utf8")).toBe("// 2");
  // Not a look at the folder, because one of the links leads out of it.
  expect((await git("-C", pulled, "ls-files")).trim().split("\n")).toEqual([
    ".env.example",
    ".gitignore",
    "in",
    "out",
    "package.json",
    "pakshi.json",
    "src/site.ts",
  ]);
  const latest = join(computer, "latest");
  await pakshi("pull", "hills", latest);
  expect((await git("-C", latest, "log", "--format=%s")).trim().split("\n")).toHaveLength(3);
  expect((await git("-C", latest, "rev-parse", "--is-shallow-repository")).trim()).toBe("false");

  // The site matters more than the copy of its source. In another project, because one can have
  // three deployments a minute.
  await page.goto(`${cloud.address}/projects`);
  await makeProject(page, "cliffs", "Western Europe");
  await write("pakshi.json", JSON.stringify({ cloud: "cliffs" }));
  await write("film.mp4", "");
  await truncate(join(folder, "film.mp4"), 40 * 1024 * 1024);
  expect((await pakshi("deploy", "--prebuilt")).answer).toMatch(
    /Release 1 is live[\s\S]+Its source isn't saved[\s\S]+film\.mp4 has 40 MB/u,
  );
}, 120_000);
