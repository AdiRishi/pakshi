import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs, parseEnv } from "node:util";

import { createControl } from "@repo/cloud-client";
import { cloudHost, projectStorage, syncDomains } from "@repo/cloud-host";
import {
  deployRelease,
  inviteOwner,
  issuePasswordReset,
  loadBuild,
  probe,
  type Change,
} from "@repo/deploy";
import { siteId } from "@repo/domains";
import { createDomainProvider } from "@repo/hostnames";
import { activeDeployment } from "@repo/publish-worker";
import { printReport, readDeployment } from "@repo/recovery-kit";
import { decodeBuild } from "@repo/release-format";
import { sharedPackages } from "@repo/runtime-assembly";
import { restoreSource } from "@repo/site-build";
import { z } from "zod";

import { workflowHostName } from "./dispatch.ts";
import { lockOperator, manageDomain } from "./domains.ts";
import { bundle, openHost } from "./host.ts";

const usage = `Usage: operator <state-directory> setup
  | publish <project> <build-file> [--settings <file>]
  | rollback <project> [build-id] [--settings <file>]
  | pull <project> <build-id> <directory>
  | invite-owner <project> <email>
  | reset-password <project> <email>
  | inspect <project> [reference]
  | backup <project> <directory>
  | domain <project> <attach|verify|status|detach> <hostname> [options]`;

/** How many arguments follow the project. The domain command reads its own. */
const actions = new Map<string, readonly [least: number, most: number]>([
  ["publish", [1, 1]],
  ["rollback", [0, 1]],
  ["pull", [2, 2]],
  ["invite-owner", [1, 1]],
  ["reset-password", [1, 1]],
  ["inspect", [0, 1]],
  ["backup", [1, 1]],
  ["domain", [0, Infinity]],
]);

export async function runOperator(argv: string[]) {
  const [directory, action = "", project, ...rest] = argv;
  const deploys = action === "publish" || action === "rollback";
  const { positionals: args, values } = deploys
    ? parseArgs({
        args: rest,
        allowPositionals: true,
        options: { settings: { type: "string" } },
      })
    : { positionals: rest, values: {} };
  const [least, most] = actions.get(action) ?? [Infinity, 0];
  const complete = project !== undefined && args.length >= least && args.length <= most;
  if (!directory || (action !== "setup" && !complete)) throw new Error(usage);

  using lock = new DatabaseSync(join(directory, "operator.sqlite"));
  lockOperator(lock);
  const cloud = await openHost(directory, action);
  const { auth, config, control, url, secret, resources, activationToken } = cloud;
  if (action === "setup") {
    for (const { project, owner } of control.projects) {
      await probe(fetch, new URL("/projects/" + project, url), {
        headers: { Authorization: "Bearer " + secret("operator-" + owner) },
      });
    }
    console.log(JSON.stringify({ url, projects: control.projects.map((p) => p.hostname) }));
    return;
  }
  const selected = config.projects.find((entry) => entry.project === project);
  const hostname = control.projects.find((entry) => entry.project === project)?.hostname;
  if (!selected || !project || !hostname) throw new Error("Choose a configured project.");
  const { owner, environment, mode } = selected;
  const actor = process.env.PAKSHI_OPERATOR ?? owner;
  if (!control.operators.some((operator) => operator.id === actor))
    throw new Error("Unknown operator.");
  const token = secret("operator-" + actor);
  const api = createControl(url, token);
  // Refuses anyone who has no part in this project's releases, before anything is read or created.
  const { role, route, expiresAt } = await api.current(project);
  if (deploys) {
    if (role !== "owner" && role !== "publisher")
      throw new Error(`${actor} may not publish ${project}.`);
    if (expiresAt !== undefined && expiresAt <= Date.now()) throw new Error("Preview expired.");
  }
  const target = { accountId: auth.accountId, name: siteId(cloud.host, selected) };
  const { sites, runtimes } = resources[environment];
  const host = cloudHost(
    {
      name: cloud.host,
      auth,
      url,
      control: api,
      activationToken,
      queue: cloud.queueName,
      releases: resources.bucketName,
    },
    {
      project,
      environment,
      hostname,
      sites,
      runtimes,
      gateway: `${cloud.host}-gateway-${environment}`,
      workflowHost: workflowHostName(cloud.host, environment),
      workflowCode: resources.workflowCode[environment],
      staffToken: secret("runtime-" + project),
      accessCode: secret("access-" + project),
      passphrase: secret("record-" + project),
    },
  );

  async function deploy(change: Change) {
    const release = await deployRelease(
      {
        ...target,
        runtimeSource: await bundle("packages/runtime-worker/src/index.ts", sharedPackages),
        catalogue: join(cloud.stateDirectory, "modules.json"),
      },
      change,
      async () => host,
    );
    const { staffToken: _staffToken, ...report } = release;
    const headerFile = join(cloud.credentials, "staff-" + project + ".header");
    if (actor === owner)
      writeFileSync(headerFile, "Authorization: Bearer " + token, { mode: 0o600 });
    console.log(
      JSON.stringify({
        ...report,
        studio: report.staff + "studio/",
        ...(actor === owner && { headerFile }),
        accessFile: join(cloud.credentials, "access-" + project),
      }),
    );
  }

  const [first = "", second = ""] = args;
  // One shell can hold the keys of several customers, and a build chooses which names it reads.
  const settings = values.settings
    ? z.record(z.string(), z.string()).parse(parseEnv(readFileSync(values.settings, "utf8")))
    : {};
  switch (action) {
    case "publish":
      return deploy({
        build: decodeBuild(readFileSync(first)),
        simulated: mode === "simulated",
        settings,
      });
    case "rollback":
      return deploy({ rollback: first || undefined, settings });
    case "pull":
      await restoreSource(await loadBuild(host, first), resolve(second));
      console.log(JSON.stringify({ buildId: first, destination: second }));
      return;
    case "domain": {
      const result = await manageDomain(args, {
        project,
        owner,
        actor,
        environment,
        canonical: hostname,
        installation: cloud.host,
        activationToken,
        auth,
        api,
        provider: createDomainProvider(auth),
        activeDeployment,
        syncDomains: () => syncDomains(target, host),
        db: lock,
      });
      console.log(JSON.stringify(result));
      return;
    }
  }

  // The rest is about people and their data.
  if (role !== "owner" || actor !== owner)
    throw new Error("Only the project owner can do this. Use the configured owner.");
  if (action === "invite-owner" || action === "reset-password") {
    const recipient = {
      staff: host.staff + "/",
      authorization: "Bearer " + token,
      email: first,
      directory: cloud.credentials,
    };
    if (action === "reset-password") {
      console.log(JSON.stringify(await issuePasswordReset({ ...recipient, activationToken })));
      return;
    }
    const result = await inviteOwner(recipient);
    if (!result.inviteFile) throw new Error("This project already has a Studio owner.");
    console.log(JSON.stringify(result));
    return;
  }
  if (!route) throw new Error("Publish a site before inspecting or backing it up.");
  const report = await readDeployment(
    action === "backup"
      ? { action, directory: first }
      : first
        ? { action: "inspect", reference: first }
        : { action: "inspect" },
    { ...auth, ...(await projectStorage(target, host)) },
    {
      host: "managed",
      project,
      environment,
      runtimeVersion: route.runtime,
      deployment: route.deployment,
    },
    await loadBuild(host, route.buildId),
  );
  printReport(report);
}

if (import.meta.main) await runOperator(process.argv.slice(2));
