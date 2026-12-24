import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { deploymentRuntime, MissingModule } from "@repo/runtime-assembly";
import { captureBuild, describeLeftOut, loadBuild } from "@repo/site-build";
import { loadSiteConfig } from "@repo/site-config";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { printProblems } from "./status.js";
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

/** Refuses what the Runtime refuses. A module that only the host has is left to its deployment. */
async function checkDefinition() {
  const { runtime } = await loadSiteConfig("build");
  const { runtimeSource, catalogue } = await runtimeBundle();
  const providers = { mode: "simulated", settings: {} } as const;
  await deploymentRuntime(runtimeSource, runtime, providers, { catalogue }).catch((error) => {
    if (!(error instanceof MissingModule)) throw error;
    console.warn(`This build was not checked with the Runtime. ${error.message}`);
  });
}

export const build = Command.make("build", {}, () =>
  Effect.tryPromise(async () => {
    await checkDefinition();
    const release = await compile();
    console.log(JSON.stringify({ buildId: release.id }));
  }),
).pipe(Command.withDescription("Compile and save the site, configuration and source together"));

const publication = {
  ...target,
  owner,
  simulateEmail: Flag.Boolean("simulate-email").pipe(
    Flag.withDefault(false),
    Flag.withDescription(
      "Make a new site a test site, which simulates email, webhooks and checkout from then on",
    ),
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
  const { deploy, readStatus } = await import("@repo/standalone");
  const release = await deploy({
    accountId,
    name,
    ...(await runtimeBundle()),
    simulated: simulateEmail,
    settings,
    build,
  });
  const access = await studioAccess(release.staff, release.headerFile, email);
  // The site is live by now, so a failed check must not look like a failed deployment.
  await readStatus({ accountId, name }).then(
    (problems) => printProblems(problems, console.error),
    (error: Error) => console.error(error.message),
  );
  console.log(JSON.stringify({ ...release, ...access }));
}

export const deploy = Command.make(
  "deploy",
  {
    ...publication,
    prebuilt: Flag.Boolean("prebuilt").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Deploy the last saved build of this folder instead of building again"),
    ),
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
