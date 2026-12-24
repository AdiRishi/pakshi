import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { captureBuild, describeLeftOut, loadBuild } from "@repo/site-build";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { printStatus } from "./status.js";
import { owner, studioAccess } from "./studio.js";
import { target } from "./target.js";

// The CLI loads site code and starts build tools in this process's environment.
const settings: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env))
  if (value !== undefined && name.startsWith("PAKSHI_") && !name.startsWith("PAKSHI_CLOUD_")) {
    settings[name] = value;
    delete process.env[name];
  }
export const catalogue = settings.PAKSHI_CATALOGUE || undefined;
delete settings.PAKSHI_CATALOGUE;

async function compile() {
  execFileSync("pnpm", ["exec", "cf", "build"], { stdio: "inherit" });
  const files = execFileSync("pnpm", ["exec", "tsc", "--listFilesOnly"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const release = await captureBuild(files.trimEnd().split(/\r?\n/u), settings);
  const leftOut = describeLeftOut();
  if (leftOut) console.warn(leftOut);
  return release;
}

export const build = Command.make("build", {}, () =>
  Effect.tryPromise(async () => {
    const release = await compile();
    console.log(JSON.stringify({ buildId: release.id }));
  }),
).pipe(Command.withDescription("Compile and save the site, configuration and source together"));

const publication = {
  ...target,
  owner,
  simulateEmail: Flag.Boolean("simulate-email").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Simulate email, webhooks and checkout on a dedicated test site"),
  ),
};

interface Publication {
  accountId: string;
  name: string;
  simulateEmail: boolean;
  owner: Option.Option<string>;
}

async function runtimeBundle() {
  return {
    runtimeSource: await readFile(new URL("./runtime.mjs", import.meta.url), "utf8"),
    catalogue,
  };
}

async function publishSite(
  { owner: email, simulateEmail, accountId, name }: Publication,
  build: Awaited<ReturnType<typeof loadBuild>>,
) {
  if (build.settings)
    throw new Error(
      "Standalone hosting cannot supply a site's own settings yet. Remove settings from defineSite.",
    );
  const { deploy } = await import("@repo/standalone");
  const release = await deploy({
    accountId,
    name,
    ...(await runtimeBundle()),
    mode: simulateEmail ? "simulated" : "production",
    settings,
    build,
  });
  const access = await studioAccess(release.staff, release.headerFile, email);
  console.log(JSON.stringify({ ...release, ...access }));
  // The site is live by now, so a failed check must not look like a failed deployment.
  await printStatus({ accountId, name }, console.error).catch((error: Error) =>
    console.error(error.message),
  );
}

export const deploy = Command.make(
  "deploy",
  {
    ...publication,
    prebuilt: Flag.Boolean("prebuilt").pipe(Flag.withDefault(false)),
  },
  (options) =>
    Effect.tryPromise(async () =>
      publishSite(options, options.prebuilt ? await loadBuild() : await compile()),
    ),
).pipe(Command.withDescription("Deploy a new or prebuilt site into your Cloudflare account"));

export const publish = Command.make(
  "publish",
  {
    ...publication,
    buildId: Argument.String("build-id"),
  },
  (options) =>
    Effect.tryPromise(async () => publishSite(options, await loadBuild(options.buildId))),
).pipe(Command.withDescription("Publish the selected saved build without rebuilding"));

export const rollback = Command.make(
  "rollback",
  {
    ...target,
    buildId: Argument.String("build-id").pipe(Argument.optional),
  },
  ({ name, accountId, buildId }) =>
    Effect.tryPromise(async () => {
      const { rollback } = await import("@repo/standalone");
      const release = await rollback({
        accountId,
        name,
        ...(await runtimeBundle()),
        settings,
        buildId: Option.getOrUndefined(buildId),
      });
      console.log(JSON.stringify(release));
    }),
).pipe(Command.withDescription("Deploy an earlier build again and keep the live data"));

export const destroy = Command.make(
  "destroy",
  {
    ...target,
    confirm: Flag.String("confirm").pipe(
      Flag.withDescription("Repeat the site name to delete its content, records and uploads"),
    ),
  },
  ({ confirm, ...site }) =>
    Effect.tryPromise(async () => {
      if (confirm !== site.name) throw new Error(`Pass --confirm ${site.name} to delete the site.`);
      const { destroy } = await import("@repo/standalone");
      await destroy(site);
      console.log(JSON.stringify({ ...site, status: "destroyed" }));
    }),
).pipe(Command.withDescription("Delete a standalone site and all of its data"));
