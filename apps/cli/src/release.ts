import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { deploymentRuntime } from "@repo/runtime-assembly";
import { captureBuild, loadBuild } from "@repo/site-build";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { owner, studioAccess } from "./studio.js";

// The CLI loads site code and starts build tools in this process's environment.
export const catalogue = process.env.PAKSHI_CATALOGUE;
const webhook = {
  destination: process.env.PAKSHI_WEBHOOK_DESTINATION,
  url: process.env.PAKSHI_WEBHOOK_URL,
  secret: process.env.PAKSHI_WEBHOOK_SECRET,
};
delete process.env.PAKSHI_CATALOGUE;
delete process.env.PAKSHI_WEBHOOK_DESTINATION;
delete process.env.PAKSHI_WEBHOOK_URL;
delete process.env.PAKSHI_WEBHOOK_SECRET;

async function compile() {
  execFileSync("pnpm", ["exec", "cf", "build"], { stdio: "inherit" });
  const files = execFileSync("pnpm", ["exec", "tsc", "--listFilesOnly"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return captureBuild(files.trimEnd().split(/\r?\n/u));
}

export const build = Command.make("build", {}, () =>
  Effect.tryPromise(async () => {
    const release = await compile();
    console.log(JSON.stringify({ buildId: release.id }));
  }),
).pipe(Command.withDescription("Compile and save the site, configuration and source together"));

export const target = {
  accountId: Flag.String("account-id").pipe(Flag.withDescription("Cloudflare account ID")),
  name: Flag.String("name").pipe(Flag.withDescription("Standalone Site Worker name")),
};
const publication = {
  ...target,
  owner,
  simulateEmail: Flag.Boolean("simulate-email").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Simulate email and webhook delivery in a dedicated test environment"),
  ),
};

interface Publication {
  accountId: string;
  name: string;
  simulateEmail: boolean;
  owner: Option.Option<string>;
}

async function publishSite(
  { accountId, name, simulateEmail, owner: email }: Publication,
  selected: Awaited<ReturnType<typeof loadBuild>>,
) {
  const { deploy } = await import("@repo/standalone");
  const runtimeSource = await readFile(new URL("./runtime.mjs", import.meta.url), "utf8");
  const {
    PAKSHI_EMAIL_FROM: from,
    PAKSHI_EMAIL_TO: to,
    PAKSHI_EMAIL_DESTINATION: destination,
  } = process.env;
  const options = {
    accountId,
    name,
    runtimeSource: await deploymentRuntime(runtimeSource, selected.config, catalogue),
    build: selected,
    authEmailFrom: process.env.PAKSHI_AUTH_EMAIL_FROM,
    webhook: simulateEmail ? undefined : webhook,
  };
  const release = await deploy(
    simulateEmail
      ? { ...options, mode: "simulated" }
      : from && to && destination
        ? { ...options, mode: "production", email: { from, to, destination } }
        : { ...options, mode: "production" },
  );
  const access = await studioAccess(release.staff, release.headerFile, email);
  console.log(JSON.stringify({ ...release, ...access }));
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
