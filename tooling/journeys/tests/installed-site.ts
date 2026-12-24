import { execFile } from "node:child_process";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, request, test as base, type Page } from "@playwright/test";
import { start } from "@repo/local-dev/start";
import { installPreview } from "@repo/package-checks/preview";
import { Predicate } from "effect";

const run = promisify(execFile);

export async function generate(directory: string) {
  const create = await installPreview(directory);
  return async (name: string, example?: string) => {
    const cwd = join(directory, name);
    await create(cwd, example);
    return cwd;
  };
}

type Sites = {
  createSite: Awaited<ReturnType<typeof generate>>;
  weekendWalks: string;
  quietWalks: string;
};

export const test = base.extend<{}, Sites>({
  createSite: [
    async ({ browserName }, use) => {
      await using directory = await mkdtempDisposable(join(tmpdir(), `pakshi-${browserName}-`));
      await use(await generate(directory.path));
    },
    { scope: "worker", timeout: 180_000 },
  ],
  weekendWalks: [
    async ({ createSite }, use) => {
      const cwd = await createSite("weekend-walks", "weekend-walks");
      await run("pnpm", ["check"], { cwd });
      await use(cwd);
    },
    { scope: "worker", timeout: 180_000 },
  ],
  quietWalks: [
    async ({ createSite }, use) => {
      const cwd = await createSite("quiet-walks", "weekend-walks");
      const config = join(cwd, "pakshi.config.ts");
      const source = await readFile(config, "utf8");
      await writeFile(config, source.replace(/notify:\s*"duty",?/u, ""));
      await run("pnpm", ["build"], { cwd });
      await use(cwd);
    },
    { scope: "worker", timeout: 180_000 },
  ],
});

export function launch(
  project: string | { directory: string; catalogue: string },
  ...flags: ("--built" | "--fresh" | `--owner=${string}`)[]
) {
  const cwd = Predicate.isString(project) ? project : project.directory;
  const env = Predicate.isString(project)
    ? process.env
    : { ...process.env, PAKSHI_CATALOGUE: project.catalogue };
  return startSite(join(cwd, "node_modules/.bin/pakshi"), ["dev", ...flags], { cwd, env });
}

export async function acceptInvitation(owner: Page, inviteFile: string | undefined) {
  if (!inviteFile) throw new Error("Missing Studio invitation");
  const invitation = (await readFile(inviteFile, "utf8")).trim();
  const password = crypto.randomUUID();
  await owner.goto(invitation).catch(() => {
    throw new Error("Could not open the Studio invitation.");
  });
  await owner.getByLabel("Your name").fill("Alex");
  expect(owner.url().includes("invite=")).toBe(false);
  await owner.getByLabel("Choose a password").fill(password);
  await owner.getByRole("button", { name: "Create account" }).click();
  await expect(owner.getByLabel("Choose a password")).toHaveCount(0);
  return password;
}

export function launchDemo(cwd: string) {
  return startSite("pnpm", ["demo"], { cwd });
}

async function startSite(...command: Parameters<typeof start>) {
  await using resources = new AsyncDisposableStack();
  const { staff: staffURL, authorization, stop, ...addresses } = await start(...command);
  resources.defer(stop);
  const staff = resources.use(
    await request.newContext({
      baseURL: staffURL,
      extraHTTPHeaders: { Authorization: authorization },
      failOnStatusCode: true,
    }),
  );
  return Object.assign(resources.move(), { ...addresses, staffURL, staff });
}
