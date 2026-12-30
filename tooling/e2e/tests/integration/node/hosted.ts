import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { type Browser, type BrowserContext, chromium, expect, type Page } from "@playwright/test";
import { serveFakeCloud } from "@repo/cloud-projects/testing";
import { passOnCode } from "@repo/cloud-projects/testing/pass-on";
import { onTestFinished } from "vitest";

import { createOrganization } from "../../../scripts/organization.ts";
import { copySite, siteEnv, startDev, workspace } from "./dev-server";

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

/** The project's private folder and the command connected to the local cloud. */
async function openFolder(cloud: string, redirect: string) {
  const computer = await mkdtemp(join(tmpdir(), "pakshi-e2e-"));
  onTestFinished(() => rm(computer, { recursive: true }));
  const folder = join(computer, "site");
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  };
  await write("../redirect.mjs", redirect);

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
    pakshi,
    /** The same command as a CI runs it. */
    withKey:
      (key: string) =>
      (...args: readonly string[]) =>
        runPakshi(args, { PAKSHI_DEPLOY_KEY: key }),
  };
}

type CloudSite = Awaited<ReturnType<typeof startCloudSite>>;

export const openPage = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name, exact: true }).click();

async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Signs somebody in with the code that the printed email has. */
export async function signIn(page: Page, { see, printed }: CloudSite, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await see(new RegExp(`Email to ${RegExp.escape(email)}[\\s\\S]+\\d{4} \\d{4} is your code`, "u"));
  const sent = [...printed().matchAll(/(\d{4} \d{4}) is your code/gu)].at(-1);
  await page.getByLabel("Code").fill(sent?.[1] ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function openMyPermissions(page: Page, site: string) {
  const sites = page.getByRole("list", { name: "Site permissions" });
  await sites.getByRole("link", { name: site, exact: true }).click();
  const me = page.getByRole("listitem").filter({ hasText: "(you)" });
  await expect(me).toContainText("No permissions");
  await me.getByRole("link").click();
}

export async function grantPermissions(page: Page, permissions: readonly string[]) {
  for (const name of permissions) await page.getByRole("checkbox", { name }).check();
  const save = page.getByRole("button", { name: "Save permissions" });
  await save.click();
  await expect(save).toBeHidden();
  await expect(page.getByRole("region", { name: "Messages" })).toContainText("Permissions saved");
}

export async function makeSite(
  page: Page,
  name: string,
  visitors: string,
  permissions: readonly string[],
) {
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await choose(page, "Where are most of its visitors?", visitors);
  await page.getByRole("button", { name: "Make the site" }).click();
  await openMyPermissions(page, name);
  await grantPermissions(page, ["See the site and its status", ...permissions]);
  await page.goto(new URL(`/sites/${name}`, page.url()).href);
  await expect(page.getByText("Not online yet")).toBeVisible();
}

/** Opens a new installation as its first administrator, who makes a site. */
async function begin(browser: Browser, cloud: CloudSite) {
  const person = await browser.newContext();
  const page = await person.newPage();
  await page.goto(`${cloud.address}/sites`);
  await signIn(page, cloud, "ada@acme.example");
  await page.getByRole("link", { name: "Open Organizations" }).click();
  await createOrganization(page, "Design");
  await page.getByRole("link", { name: "Create one" }).click();
  return { person, page };
}

/** Lets the command on a computer act for somebody, as they do on the page. */
async function connect(person: BrowserContext, { pakshi }: Awaited<ReturnType<typeof openFolder>>) {
  const { answer } = await pakshi("login", "--json");
  const page = await person.newPage();
  await page.goto(JSON.parse(answer).url);
  await page.getByRole("button", { name: "Allow access and show the code" }).click();
  await pakshi("login", (await page.locator("p output").textContent()) ?? "");
  await page.close();
}

export async function projectFolder(cloud: CloudSite, name: string, person: BrowserContext) {
  const site = await openFolder(cloud.address, cloud.redirect);
  await site.write("pakshi.json", JSON.stringify({ cloud: name }));
  await connect(person, site);
  return site;
}

export async function createProject(name: string, permissions: readonly string[]) {
  const cloud = await startCloudSite();
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const { person, page } = await begin(browser, cloud);
  await makeSite(page, name, "Africa", permissions);
  const site = await projectFolder(cloud, name, person);
  return { ...site, cloud, browser, page };
}
