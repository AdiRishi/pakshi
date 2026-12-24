import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { captureBuild, describeLeftOut, loadBuild } from "@repo/site-build";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { version } from "../package.json";
import { printStatus } from "./status.js";
import { owner, studioAccess } from "./studio.js";
import { target } from "./target.js";

// The CLI loads site code and starts build tools in this process's environment.
const settings: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env))
  if (value && name.startsWith("PAKSHI_") && !name.startsWith("PAKSHI_CLOUD_")) {
    settings[name] = value;
    delete process.env[name];
  }
export const catalogue = settings.PAKSHI_CATALOGUE;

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

const runtimeTarget = {
  ...target,
  simulateEmail: Flag.Boolean("simulate-email").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Simulate email, webhooks and checkout on a dedicated test site"),
  ),
};
const publication = { ...runtimeTarget, owner };

interface Publication {
  accountId: string;
  name: string;
  simulateEmail: boolean;
  owner: Option.Option<string>;
}

async function runtimeOptions({ accountId, name, simulateEmail }: Omit<Publication, "owner">) {
  const runtimeSource = await readFile(new URL("./runtime.mjs", import.meta.url), "utf8");
  return {
    accountId,
    name,
    runtimeSource,
    runtimeMajor: Number.parseInt(version, 10),
    catalogue,
    mode: simulateEmail ? ("simulated" as const) : ("production" as const),
    authEmailFrom: settings.PAKSHI_AUTH_EMAIL_FROM,
    settings,
  };
}

async function publishSite(
  { owner: email, ...options }: Publication,
  build: Awaited<ReturnType<typeof loadBuild>>,
) {
  if (build.settings)
    throw new Error(
      "Standalone hosting cannot supply a site's own settings yet. Remove settings from defineSite.",
    );
  const { deploy } = await import("@repo/standalone");
  const release = await deploy({ ...(await runtimeOptions(options)), build });
  const access = await studioAccess(release.staff, release.headerFile, email);
  console.log(JSON.stringify({ ...release, ...access }));
  // The site is live by now, so a failed check must not look like a failed deployment.
  await printStatus(options, console.error).catch((error: Error) => console.error(error.message));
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

export const upgrade = Command.make("upgrade", runtimeTarget, (options) =>
  Effect.tryPromise(async () => {
    const { upgrade } = await import("@repo/standalone");
    const release = await upgrade(await runtimeOptions(options));
    console.log(JSON.stringify(release));
  }),
).pipe(Command.withDescription("Upgrade the standalone Runtime without rebuilding the live site"));

export const rollback = Command.make(
  "rollback",
  {
    ...target,
    buildId: Argument.String("build-id").pipe(Argument.optional),
  },
  ({ name, accountId, buildId }) =>
    Effect.tryPromise(async () => {
      const { rollback } = await import("@repo/standalone");
      const release = await rollback(
        Option.isSome(buildId) ? { accountId, name, buildId: buildId.value } : { accountId, name },
      );
      console.log(JSON.stringify(release));
    }),
).pipe(Command.withDescription("Restore a previous site build and retain the live data"));

export const reconcile = Command.make(
  "reconcile",
  {
    ...target,
    confirmNotSent: Flag.String("confirm-not-sent").pipe(
      Flag.withDescription(
        "Clear worker/versionId only after confirming the activation request never reached Cloudflare",
      ),
      Flag.optional,
    ),
  },
  ({ confirmNotSent, ...site }) =>
    Effect.tryPromise(async () => {
      const { reconcile } = await import("@repo/standalone");
      const result = await reconcile({
        ...site,
        confirmNotSent: Option.getOrUndefined(confirmNotSent),
      });
      console.log(JSON.stringify(result));
    }),
).pipe(Command.withDescription("Show the pending standalone activation in the local ledger"));
