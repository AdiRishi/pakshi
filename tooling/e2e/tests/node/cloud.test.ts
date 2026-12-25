import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { chromium, expect } from "@playwright/test";
import { serveFakeCloud } from "@repo/cloud-projects/testing";
import { passOnCode } from "@repo/cloud-projects/testing/pass-on";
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
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  const build = ".cloudflare/output/v1";
  const definition = {
    format: 1,
    name: "Walks",
    timeZone: "UTC",
    languages: ["en"],
    collections: {},
    pages: {},
    secrets: [],
    handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  };
  await write(`${build}/definition.json`, JSON.stringify(definition));
  const worker = { compatibilityDate: "2026-12-01", manifest: { mainModule: "index.js" } };
  await write(`${build}/workers/default/worker.config.json`, JSON.stringify(worker));
  await write(`${build}/workers/default/assets/walks.txt`, "Up the hill");
  return {
    folder,
    computer,
    write,
    /** Changes what the home page says. */
    writePage: (page: string) => write(`${build}/workers/default/bundle/index.js`, page),
    pakshi: async (...args: readonly string[]) => {
      const { stdout, stderr } = await run(
        process.execPath,
        [
          "--import",
          join(computer, "redirect.mjs"),
          join(workspace, "apps/cli/dist/index.js"),
          ...args,
        ],
        { cwd: folder, env: { ...process.env, PAKSHI_CLOUD: cloud, XDG_CONFIG_HOME: computer } },
      );
      return { answer: stdout, steps: stderr };
    },
  };
}

it("takes somebody from an invitation to a site online, and lets them look after it", async () => {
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

  const { computer, folder, write, writePage, pakshi } = await openFolder(address, redirect);
  const { answer } = await pakshi("login", "--json");
  const terminal = await person.newPage();
  await terminal.goto(JSON.parse(answer).url);
  await terminal.getByRole("button", { name: "Let it in" }).click();
  await pakshi("login", (await terminal.locator("output").textContent()) ?? "");
  expect((await stat(join(computer, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await write("pakshi.json", JSON.stringify({ cloud: "walks" }));
  await writePage("Up the hill");
  await write("src/site.ts", "// the first");
  // The site is a part of a larger repository, which has a rule of its own.
  await run("git", ["init", "--quiet", computer]);
  await write("../.gitignore", "keys.json\n");
  await write("keys.json", "nobody-may-see-this");
  await write(".gitignore", "drafts\n");
  await write("drafts/idea.txt", "not yet");
  await write(".env.example", "WEATHER_KEY=");
  // No rule of this site's own names these.
  for (const path of [".dev.vars", ".env.production", "node_modules/a/index.js", "app/.env"])
    await write(path, "WEATHER_KEY=nobody-may-see-this");
  const first = await pakshi("deploy", "--prebuilt");
  expect(first.answer).toContain("Release 1 is live at https://walks.sites.example");
  expect(first.answer).toMatch(/https:\/\/walks\.studio\.example\/studio\//u);
  expect(first.steps).toContain("Uploading");
  expect(first.answer).toMatch(
    /Its source is saved\.[\s\S]+These stay on this computer: \.dev\.vars/u,
  );
  // As a window does when somebody comes back to it.
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(page.getByText("Release 1 has been online")).toBeVisible();

  await writePage("Down the hill");
  await write("src/site.ts", "// the second");
  await write("film.mp4", "");
  await truncate(join(folder, "film.mp4"), 40 * 1024 * 1024);
  // The site matters more than the copy of its source.
  expect((await pakshi("deploy", "--prebuilt")).answer).toMatch(
    /Release 2 is live[\s\S]+Its source isn't saved[\s\S]+film\.mp4 has 40 MB/u,
  );
  const pageOf = async () => (await account.visit("walks").json()).page;
  expect(await pageOf()).toBe("Down the hill");
  const { answer: back } = await pakshi("rollback");
  expect(back).toContain("What was release 1 is live again");
  expect(await pageOf()).toBe("Up the hill");
  const [, command = ""] = /`npx pakshi (pull walks [^`]+)`/u.exec(back) ?? [];
  await pakshi(...command.split(" "));
  const pulled = join(computer, "walks-3");
  expect(await readFile(join(pulled, "src/site.ts"), "utf8")).toBe("// the first");
  const names = (await readdir(pulled, { recursive: true })).filter(
    (name) => !name.startsWith(".git/"),
  );
  expect(names.toSorted()).toEqual([
    ".env.example",
    ".git",
    ".gitignore",
    "package.json",
    "pakshi.json",
    "src",
    "src/site.ts",
  ]);
  expect((await pakshi("status")).answer).toMatch(
    /Release 3 of walks is live[\s\S]+ 2 {2}went live/u,
  );
  await comeBack();
  await expect(page.getByText("Release 3 has been online")).toBeVisible();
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
  await expect(page.getByText("Release 3 has been online")).toBeVisible();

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
