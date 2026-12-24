import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { saveStaffHeader, unlinkProject } from "@repo/cli-session";
import { maxBuild, tooLarge, type ReleaseCommand } from "@repo/cloud-contract";
import { encodeBuild } from "@repo/release-format";
import { deploymentRuntime, MissingModule, requireOwnModules } from "@repo/runtime-assembly";
import { captureBuild, describeLeftOut, loadBuild } from "@repo/site-build";
import { loadSiteConfig } from "@repo/site-config";
import type { HealthProblem } from "@repo/studio-contract/site";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { printProblems } from "./status.js";
import { owner, studioAccess } from "./studio.js";
import { findSite, site, type CloudSite, type SiteFlags } from "./target.js";

// The CLI loads site code and starts build tools in this process's environment.
export const settings: Record<string, string> = {};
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

export const siteSetup = {
  owner,
  simulateEmail: Flag.Boolean("simulate-email").pipe(
    Flag.withDefault(false),
    Flag.withDescription(
      "Make a new site a test site, which simulates email, webhooks and checkout from then on",
    ),
  ),
};

const publication = { ...site, ...siteSetup };

interface Publication extends SiteFlags {
  readonly simulateEmail: boolean;
  readonly owner: Option.Option<string>;
}

export async function runtimeBundle() {
  return {
    runtimeSource: await readFile(new URL("./runtime.mjs", import.meta.url), "utf8"),
    catalogue,
  };
}

/** The site is live by now, so a failed check must not look like a failed deployment. */
async function printHealth(read: () => Promise<readonly HealthProblem[]>) {
  await read().then(
    (problems) => printProblems(problems, console.error),
    (error: Error) => console.error(error.message),
  );
}

/** Has Pakshi Cloud deploy a build, or an earlier one again, and prints what it reports. */
async function deployToCloud(
  { client, project, origin }: CloudSite,
  command: ReleaseCommand,
  build?: Uint8Array<ArrayBuffer>,
) {
  const session = await client.scopes();
  const release = await client.deploy(project, command, build, console.error);
  const headerFile = session?.scopes.includes("staff") ? await saveStaffHeader(origin) : undefined;
  return { ...release, headerFile };
}

async function publishSite(
  { owner: email, simulateEmail, ...options }: Publication,
  selectBuild: () => ReturnType<typeof loadBuild>,
) {
  const found = await findSite(options);
  if (found.host === "cloud") {
    if (Option.isSome(email))
      throw new Error(
        "On Pakshi Cloud, whoever created the project owns its Studio. Leave out --owner, and invite other people in the Studio.",
      );
    const build = await selectBuild();
    requireOwnModules(build.config);
    const command = { command: "deploy", simulated: simulateEmail, settings } as const;
    const bytes = encodeBuild(build);
    if (bytes.byteLength > maxBuild) throw new Error(tooLarge);
    const release = await deployToCloud(found, command, bytes);
    await printHealth(async () => (await found.client.status(found.project)).problems);
    console.log(JSON.stringify(release));
    return;
  }
  const { accountId, name } = found;
  const build = await selectBuild();
  const { deploy } = await import("@repo/standalone");
  const release = await deploy({
    accountId,
    name,
    ...(await runtimeBundle()),
    simulated: simulateEmail,
    settings,
    build,
  });
  await printRelease(release, email);
}

/** Checks the site after a deployment and prints how to reach it. */
export async function printRelease(
  release: Awaited<ReturnType<typeof import("@repo/standalone").deploy>>,
  email: Option.Option<string>,
) {
  const { accountId, name } = release;
  const { readStatus } = await import("@repo/standalone");
  const access = await studioAccess(release.staff, release.headerFile, email);
  await printHealth(() => readStatus({ accountId, name }));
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
      publishSite(options, () => (options.prebuilt ? loadBuild() : compile())),
    ),
).pipe(
  Command.withDescription(
    "Deploy the site to your Cloudflare account or to its Pakshi Cloud project",
  ),
);

export const publish = Command.make(
  "publish",
  {
    ...publication,
    buildId: Argument.String("build-id"),
  },
  (options) =>
    Effect.tryPromise(async () => publishSite(options, () => loadBuild(options.buildId))),
).pipe(Command.withDescription("Publish the selected saved build without rebuilding"));

export const rollback = Command.make(
  "rollback",
  {
    ...site,
    buildId: Argument.String("build-id").pipe(
      Argument.optional,
      Argument.map(Option.getOrUndefined),
    ),
  },
  ({ buildId, ...options }) =>
    Effect.tryPromise(async () => {
      const found = await findSite(options);
      if (found.host === "cloud") {
        const command = { command: "rollback", buildId, settings } as const;
        console.log(JSON.stringify(await deployToCloud(found, command)));
        return;
      }
      const { rollback } = await import("@repo/standalone");
      const release = await rollback({
        accountId: found.accountId,
        name: found.name,
        ...(await runtimeBundle()),
        settings,
        buildId,
      });
      console.log(JSON.stringify(release));
    }),
).pipe(Command.withDescription("Deploy an earlier build again and keep the live data"));

export const destroy = Command.make(
  "destroy",
  {
    ...site,
    confirm: Flag.String("confirm").pipe(
      Flag.withDefault(""),
      Flag.withDescription(
        "Repeat the name of the site or project to delete its content, records and uploads",
      ),
    ),
  },
  ({ confirm, ...options }) =>
    Effect.tryPromise(async () => {
      const found = await findSite(options);
      const name = found.host === "cloud" ? found.project : found.name;
      if (confirm !== name)
        throw new Error(
          `This deletes ${name} with all of its data for good. Back it up first with pakshi backup. Subscriptions and open payment pages go on at the payment provider. To delete it, pass --confirm ${name}.`,
        );
      if (found.host === "cloud") {
        await found.client.destroy(name, console.error);
        await unlinkProject(found.origin, name);
        console.log(JSON.stringify({ project: name, status: "destroyed" }));
        return;
      }
      const { accountId } = found;
      const { destroy } = await import("@repo/standalone");
      await destroy({ accountId, name });
      console.log(JSON.stringify({ accountId, name, status: "destroyed" }));
    }),
).pipe(
  Command.withDescription("Delete a site or a Pakshi Cloud project with all of its data, for good"),
);
