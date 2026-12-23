import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

import { expect, request, test as base, type Page } from "@playwright/test";
import { installPreview } from "@repo/package-checks/preview";
import { Option, Predicate, Schema } from "effect";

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

const readReady = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      site: Schema.NonEmptyString,
      staff: Schema.NonEmptyString,
      headerFile: Schema.NonEmptyString,
      inviteFile: Schema.optionalKey(Schema.NonEmptyString),
      buildId: Schema.NonEmptyString,
      runId: Schema.NonEmptyString,
    }),
  ),
);

export function launch(
  project: string | { directory: string; catalogue: string },
  ...flags: ("--built" | "--fresh" | `--owner=${string}`)[]
) {
  const cwd = Predicate.isString(project) ? project : project.directory;
  const env = Predicate.isString(project)
    ? process.env
    : { ...process.env, PAKSHI_CATALOGUE: project.catalogue };
  return startSite(cwd, join(cwd, "node_modules/.bin/pakshi"), ["dev", ...flags], env);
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
  return startSite(cwd, "pnpm", ["demo"]);
}

async function startSite(cwd: string, command: string, args: string[], env = process.env) {
  await using resources = new AsyncDisposableStack();
  const cli = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(cli, "close");
  resources.defer(async () => {
    cli.kill("SIGINT");
    await closed;
  });
  const timeout = setTimeout(() => cli.kill("SIGKILL"), 60_000);
  const logs: string[] = [];
  for await (const line of createInterface({ input: cli.stdout })) {
    const event = readReady(line);
    if (Option.isNone(event)) {
      logs.push(line);
      continue;
    }
    clearTimeout(timeout);
    const { site, staff: staffURL, headerFile } = event.value;
    const header = await readFile(headerFile, "utf8");
    const staff = resources.use(
      await request.newContext({
        baseURL: staffURL,
        extraHTTPHeaders: { Authorization: header.replace(/^Authorization: /u, "").trim() },
        failOnStatusCode: true,
      }),
    );
    return Object.assign(resources.move(), {
      site,
      staffURL,
      staff,
      inviteFile: event.value.inviteFile,
    });
  }
  clearTimeout(timeout);
  throw new Error(`pakshi dev exited before it was ready\n${logs.join("\n")}`);
}
