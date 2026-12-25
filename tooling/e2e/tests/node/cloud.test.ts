import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { chromium, expect } from "@playwright/test";
import { serveFakeCloud } from "@repo/cloud-projects/testing";
import { passOnCode } from "@repo/cloud-projects/testing/pass-on";
import type { SiteDefinition } from "@repo/definition";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { it, onTestFinished } from "vitest";

import { copySite, startDev, workspace } from "./dev-server";

const run = promisify(execFile);

/** The Cloud site on this computer, with an account of Cloudflare that isn't real. */
async function startCloudSite() {
  const cloud = await serveFakeCloud();
  onTestFinished(() => void cloud.stop());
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
  format: 1,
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
  const folder = await mkdtemp(join(tmpdir(), "pakshi-e2e-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  };
  await write("redirect.mjs", redirect);
  await write(
    "package.json",
    JSON.stringify({ scripts: { build: "true" }, dependencies: { pakshi: "1.0.0" } }),
  );
  const build = ".cloudflare/output/v1";
  await write(`${build}/definition.json`, JSON.stringify(definition));
  const worker = { compatibilityDate: "2026-12-01", manifest: { mainModule: "index.js" } };
  await write(`${build}/workers/default/worker.config.json`, JSON.stringify(worker));
  await write(`${build}/workers/default/assets/walks.txt`, "Up the hill");
  return {
    folder,
    write,
    /** Changes what the home page says. */
    writePage: (page: string) => write(`${build}/workers/default/bundle/index.js`, page),
    pakshi: async (...args: readonly string[]) => {
      const { stdout, stderr } = await run(
        process.execPath,
        [
          "--import",
          join(folder, "redirect.mjs"),
          join(workspace, "apps/cli/dist/index.js"),
          ...args,
        ],
        { cwd: folder, env: { ...process.env, PAKSHI_CLOUD: cloud, XDG_CONFIG_HOME: folder } },
      );
      return { answer: stdout, steps: stderr };
    },
  };
}

it("takes somebody from an invitation to a site online, lets them look after it, and moves its data", async () => {
  const { address, studio, see, printed, account, redirect } = await startCloudSite();
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());

  const operator = await browser.newPage();
  await operator.goto(studio);
  await operator.getByRole("link", { name: "People" }).first().click();
  await operator.getByRole("link", { name: "Add someone" }).click();
  await operator.getByRole("textbox", { name: "Email" }).fill("asha@example.com");
  await operator.getByRole("button", { name: "Save" }).click();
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
  await page.getByLabel("Name").fill("walks");
  await page.getByRole("button", { name: "Make the project" }).click();
  await expect(page.getByText("Not online yet")).toBeVisible();

  const { folder, write, writePage, pakshi } = await openFolder(address, redirect);
  const { answer } = await pakshi("login", "--json");
  const terminal = await person.newPage();
  await terminal.goto(JSON.parse(answer).url);
  await terminal.getByRole("button", { name: "Let it in" }).click();
  await pakshi("login", (await terminal.locator("output").textContent()) ?? "");
  expect((await stat(join(folder, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  await writePage("Up the hill");
  const first = await pakshi("deploy", "--prebuilt");
  expect(first.answer).toContain("Release 1 is live at https://walks.sites.example");
  expect(first.answer).toMatch(/https:\/\/walks\.studio\.example\/studio\//u);
  expect(first.steps).toContain("Uploading");
  // As a window does when somebody comes back to it.
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(page.getByText("Release 1 has been online")).toBeVisible();

  await writePage("Down the hill");
  await pakshi("deploy", "--prebuilt");
  const pageOf = async () => (await account.visit("walks").json()).page;
  expect(await pageOf()).toBe("Down the hill");
  expect((await pakshi("rollback")).answer).toContain("What was release 1 is live again");
  expect(await pageOf()).toBe("Up the hill");
  expect((await pakshi("status")).answer).toMatch(
    /Release 3 of walks is live[\s\S]+ 2 {2}went live/u,
  );
  await comeBack();
  await expect(page.getByText("Release 3 has been online")).toBeVisible();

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
  await expect(page.getByText("Release 3 has been online")).toBeVisible();
  const databaseOf = (id: number) => {
    const found = [...account.databases.values()][id];
    if (!found) throw new Error(`There is no database ${id}.`);
    return found;
  };
  await expect
    .poll(async () => (await pakshi("status")).answer, { timeout: 20_000 })
    .not.toContain("happening now");
  const { sql, past, live } = databaseOf(0);
  fillShop(sql, account.files, 20, definition);
  // As the Runtime writes down the live release. The fake one has no table for it.
  sql
    .prepare("INSERT INTO pakshi_releases VALUES (?, ?, 0, 0)")
    .run(live, JSON.stringify(definition));
  const records = contentOf(sql);
  const earlier = "2026-12-25T09:00:00.000Z";
  past.push({ at: Date.parse(earlier), content: sql.serialize() });
  doBusiness(sql, 1);
  const rewound = await pakshi("rewind", earlier, "--confirm", "walks");
  expect(contentOf(sql)).toBe(records);
  expect(rewound.answer).toMatch(/npx pakshi rewind 20\S+Z/u);
  await comeBack();
  await expect(page.getByText("The records were taken back")).toBeVisible();

  const copy = join(folder, "copy");
  expect((await pakshi("backup", copy)).answer).toContain("has the records of walks");
  await page.goto(`${address}/projects`);
  await page.getByLabel("Name").fill("hills");
  await page.getByRole("button", { name: "Make the project" }).click();
  await expect(page.getByText("Not online yet")).toBeVisible();
  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  expect((await pakshi("deploy", "--dry-run")).answer).toContain("- Put hills online");
  expect((await pakshi("restore", copy)).answer).toContain(
    "https://hills.sites.example has the records and files",
  );
  expect(contentOf(databaseOf(1).sql)).toBe(records);
  await comeBack();
  await expect(page.getByText("Release 1 has been online")).toBeVisible();
}, 120_000);
