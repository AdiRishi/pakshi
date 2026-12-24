import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs, parseEnv } from "node:util";

import { savePrivateFile } from "@repo/cli-session";
import { createAccounts, createControl } from "@repo/cloud-client";
import { cloudHost, projectStorage, syncDomains } from "@repo/cloud-host";
import { readInstallation, type Installation } from "@repo/cloud-infra";
import { deployRelease, issuePasswordReset, loadBuild, type Change } from "@repo/deploy";
import { siteId } from "@repo/domains";
import { createDomainProvider } from "@repo/hostnames";
import { cloudflareToken } from "@repo/provision";
import { printReport, readDeployment } from "@repo/recovery-kit";
import { decodeBuild } from "@repo/release-format";
import { sharedPackages } from "@repo/runtime-assembly";
import { restoreSource } from "@repo/site-build";
import * as Redacted from "effect/Redacted";
import { z } from "zod";

import { bundle } from "./bundle.ts";
import { lockOperator, manageDomain } from "./domains.ts";

const usage = `Usage: operator [--stage <name>] <command>
  invite <email>
  publish <project> <build-file> [--settings <file>] [--simulate-email]
  rollback <project> [build-id] [--settings <file>]
  pull <project> <build-id> <directory>
  reset-password <project> <email>
  inspect <project> [reference]
  backup <project> <directory>
  domain <project> <attach|verify|status|detach> <hostname> [options]`;

/** How many arguments follow the command. The domain command reads its own. */
const commands = new Map<string, readonly [least: number, most: number]>([
  ["invite", [1, 1]],
  ["publish", [2, 2]],
  ["rollback", [1, 2]],
  ["pull", [3, 3]],
  ["reset-password", [2, 2]],
  ["inspect", [1, 2]],
  ["backup", [2, 2]],
  ["domain", [1, Infinity]],
]);

export async function runOperator(argv: string[], open = readInstallation) {
  const [stage = "", command = "", ...rest] =
    argv[0] === "--stage" ? argv.slice(1) : ["prod", ...argv];
  const deploys = command === "publish" || command === "rollback";
  const { positionals, values } = deploys
    ? parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          settings: { type: "string" },
          "simulate-email": { type: "boolean", default: false },
        },
      })
    : { positionals: rest, values: {} };
  const [least, most] = commands.get(command) ?? [Infinity, 0];
  if (positionals.length < least || positionals.length > most) throw new Error(usage);

  const cloud = await open(stage);
  const operatorToken = Redacted.value(cloud.operatorToken);
  if (command === "invite") {
    const { link, expiresAt } = await createAccounts(cloud.url, operatorToken).inviteAccount(
      positionals[0] ?? "",
    );
    console.log(JSON.stringify({ inviteFile: await savePrivateFile(link), expiresAt }));
    return;
  }

  const [project = "", ...args] = positionals;
  const api = createControl(cloud.url, operatorToken);
  // Refuses a project that nobody has created, before anything is read or created for it.
  const { route } = await api.current(project);
  const auth = { accountId: cloud.accountId, token: await cloudflareToken(cloud.accountId) };
  const target = { accountId: cloud.accountId, name: siteId(cloud.name, project) };
  const host = cloudHost({ ...cloud, auth, control: api }, project);
  const [first = "", second = ""] = args;

  switch (command) {
    case "publish":
    case "rollback": {
      // One shell can hold the keys of several customers, and a build chooses which names it reads.
      const settings = values.settings
        ? z.record(z.string(), z.string()).parse(parseEnv(readFileSync(values.settings, "utf8")))
        : {};
      const change: Change =
        command === "rollback"
          ? { rollback: first || undefined, settings }
          : {
              build: decodeBuild(readFileSync(first)),
              simulated: values["simulate-email"] === true,
              settings,
            };
      const { staffToken: _staffToken, ...report } = await deployRelease(
        {
          ...target,
          runtimeSource: await bundle("packages/runtime-worker/src/index.ts", sharedPackages),
          catalogue: join(privateDirectory(cloud), "modules.json"),
        },
        change,
        async () => host,
      );
      console.log(
        JSON.stringify({
          ...report,
          studio: report.staff + "studio/",
          webhooks: host.publicUrl + "webhooks/",
        }),
      );
      return;
    }
    case "pull":
      await restoreSource(await loadBuild(host, first), resolve(second));
      console.log(JSON.stringify({ buildId: first, destination: second }));
      return;
    case "domain": {
      using db = new DatabaseSync(join(privateDirectory(cloud), "operator.sqlite"));
      lockOperator(db);
      console.log(
        JSON.stringify(
          await manageDomain(args, {
            project,
            service: cloud.dispatcher,
            auth,
            api,
            provider: createDomainProvider(auth),
            syncDomains: () => syncDomains(target, host),
            db,
          }),
        ),
      );
      return;
    }
    case "reset-password":
      console.log(
        JSON.stringify(
          await issuePasswordReset({
            staff: host.staff + "/",
            authorization: "Bearer " + operatorToken,
            email: first,
            directory: privateDirectory(cloud),
          }),
        ),
      );
      return;
  }

  if (!route) throw new Error("Publish a site before inspecting or backing it up.");
  const report = await readDeployment(
    command === "backup"
      ? { action: "backup", directory: first }
      : first
        ? { action: "inspect", reference: first }
        : { action: "inspect" },
    { ...auth, ...(await projectStorage(target, host)) },
    {
      host: "managed",
      project,
      runtimeVersion: route.runtime,
      deployment: route.deployment,
    },
    await loadBuild(host, route.buildId),
  );
  printReport(report);
}

/** Where this machine keeps the operator's files for one installation. */
function privateDirectory({ name }: Installation) {
  const directory = join(homedir(), ".pakshi", "operator", name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

if (import.meta.main) await runOperator(process.argv.slice(2));
