import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { savePrivateFile } from "@repo/cli-session";
import { createAccounts, createControl } from "@repo/cloud-client";
import { cloudHost, projectStorage, syncDomains } from "@repo/cloud-host";
import { readInstallation, type Installation } from "@repo/cloud-infra";
import { loadBuild } from "@repo/deploy";
import { siteId } from "@repo/domains";
import { createDomainProvider } from "@repo/hostnames";
import { cloudflareToken } from "@repo/provision";
import { printReport, readDeployment } from "@repo/recovery-kit";
import * as Redacted from "effect/Redacted";

import { lockOperator, manageDomain } from "./domains.ts";

const usage = `Usage: operator [--stage <name>] <command>
  invite <email>
  reset-password <email>
  inspect <project> [reference]
  backup <project> <directory>
  domain <project> <attach|verify|status|detach> <hostname> [options]`;

/** How many arguments follow the command. The domain command reads its own. */
const commands = new Map<string, readonly [least: number, most: number]>([
  ["invite", [1, 1]],
  ["reset-password", [1, 1]],
  ["inspect", [1, 2]],
  ["backup", [2, 2]],
  ["domain", [1, Infinity]],
]);

export async function runOperator(argv: string[], open = readInstallation) {
  const [stage = "", command = "", ...positionals] =
    argv[0] === "--stage" ? argv.slice(1) : ["prod", ...argv];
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

  if (command === "reset-password") {
    const accounts = createAccounts(cloud.url, operatorToken);
    const link = await accounts.resetPassword(positionals[0] ?? "");
    console.log(JSON.stringify({ resetFile: await savePrivateFile(link) }));
    return;
  }

  const [project = "", ...args] = positionals;
  const api = createControl(cloud.url, operatorToken);
  // Refuses a project that nobody has created.
  const { route } = await api.current(project);
  const auth = { accountId: cloud.accountId, token: await cloudflareToken(cloud.accountId) };
  const target = { accountId: cloud.accountId, name: siteId(cloud.name, project) };
  const host = cloudHost({ ...cloud, auth, control: api }, project);
  const [first = ""] = args;

  if (command === "domain") {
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

  if (!route) throw new Error("Deploy the project before inspecting or backing it up.");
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
