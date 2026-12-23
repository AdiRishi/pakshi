import { randomUUID } from "node:crypto";

import {
  checkCompatibility,
  issuePasswordReset,
  prepareSchema,
  probe,
  verifyAssets,
} from "@repo/deploy";
import { hasScheduledWork } from "@repo/module-plan";
import { provisionDatabase, provisionBuckets } from "@repo/provision";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import { stageRuntime, stageSite, stageSiteTarget } from "@repo/publish-worker";
import type { ReleaseBuild } from "@repo/release-format";
import { loadBuild } from "@repo/site-build";

import { openLedger, type Deployment, type Target } from "./ledger.ts";
import { runtimeSettings, type RuntimeOptions } from "./runtime.ts";
import { connect, workerHost } from "./workers.ts";
import {
  finishWorkflowBindings,
  prepareWorkflows,
  selectWorkflows,
  workflowHost,
} from "./workflows.ts";

const cloudflareHost = {
  ...workerHost,
  provisionDatabase,
  provisionBuckets,
  ...workflowHost,
  stageRuntime,
  stageSite,
  stageSiteTarget,
};

type Publish = RuntimeOptions & { build: ReleaseBuild };
interface Rollback extends Target {
  buildId?: string;
}

export function deploy(options: Publish, host = cloudflareHost) {
  return release(options, host);
}

export function rollback(options: Rollback, host = cloudflareHost) {
  return release(options, host);
}

export async function resetStaffPassword(target: Target & { email: string }, host = workerHost) {
  using resources = new DisposableStack();
  const ledger = openLedger(resources, target, "existing");
  const { runtime, upgrading } = ledger.state;
  if (!runtime?.id || upgrading)
    throw new Error("Confirm the standalone Runtime before resetting a password.");
  const { staff, runtimeName, verify, headers } = await connect(ledger, host);
  await verify(runtimeName, { id: runtime.id, versionId: runtime.versionId });
  return await issuePasswordReset(
    {
      staff,
      email: target.email,
      directory: ledger.stateDirectory,
      authorization: headers.authorization,
    },
    host.fetch,
  );
}

async function release(options: Publish | Rollback, host: typeof cloudflareHost) {
  const settings = "build" in options ? runtimeSettings(options, options.build.config) : undefined;
  using resources = new DisposableStack();
  const ledger = openLedger(resources, options);
  if (ledger.state.upgrading && !ledger.state.upgrading.bindingsOnly)
    throw new Error("A Runtime upgrade is pending. Retry pakshi upgrade before changing the site.");
  const { accountId, name } = options;
  const source = !ledger.state.runtime && settings ? await settings.assemble() : undefined;
  const workers = await connect(ledger, host);
  await workers.verifyDatabase();
  if (ledger.state.upgrading?.bindingsOnly) await finishWorkflowBindings(ledger, workers, host);
  const { owner, switching, runtime: installed } = ledger.state;
  const { auth, runtimeName, site, staff, headers } = workers;
  async function openStudio(build: ReleaseBuild, release: string) {
    if (build.config.content) {
      await probe(
        host.fetch,
        new URL("/preview-release", staff),
        {
          method: "POST",
          headers: { ...headers, "X-Pakshi-Release": release },
        },
        release,
      );
    }
    await workers.transition("confirm");
  }

  const verified =
    settings && installed
      ? await settings.verify(installed, ledger.staffToken, () =>
          host.readRuntimeSource(auth, runtimeName, installed.versionId),
        )
      : installed;
  if (switching) {
    const live = await workers.resolveActivation(name, switching.versionId);
    if (installed?.id)
      await workers.verify(runtimeName, { id: installed.id, versionId: installed.versionId });
    const activated = await loadBuild(switching.buildId);
    await openStudio(activated, activated.id + ":" + (ledger.deployment + 1));
    if (installed?.workflows)
      await selectWorkflows(
        host,
        workers,
        "activate",
        activated,
        ledger.deployment + 1,
        installed.versionId,
      );
    ledger.save({
      switching: null,
      releases: [...ledger.state.releases, { ...switching, ...live, unconfirmed: true }],
    });
  }
  const { releases } = ledger.state;
  const current = releases.at(-1);
  const previous = current && (await loadBuild(current.buildId));

  let build: ReleaseBuild;
  if ("build" in options) {
    build = options.build;
  } else {
    const earlier = releases.slice(0, -1).filter((entry) => !entry.unconfirmed);
    const id =
      options.buildId ??
      (current?.rollback && current.unconfirmed ? current.buildId : earlier.at(-1)?.buildId);
    if (!id || !earlier.some((entry) => entry.buildId === id)) {
      throw new Error("Select an earlier build deployed to this site to roll back.");
    }
    build = await loadBuild(id);
  }
  const baseline =
    previous ??
    (installed && installed.buildId !== build.id ? await loadBuild(installed.buildId) : undefined);
  if (baseline) checkCompatibility(baseline, build);
  if (
    build.config.data &&
    verified &&
    "sdk" in verified &&
    verified.sdk === "legacy" &&
    verified.buildId !== build.id &&
    !releases.some((release) => release.buildId === build.id)
  )
    throw new Error("Run pakshi upgrade before publishing new code that uses private records.");
  let expectedSite: Deployment | undefined = current ?? ledger.state.siteBinding ?? undefined;
  let siteTarget = ledger.state.siteTarget;
  if (!installed && !expectedSite && !siteTarget) {
    await workers.verify(name);
    await workers.verify(runtimeName);
    const versionId = await host.stageSiteTarget(auth, name, owner);
    await workers.verify(name);
    ledger.save({ siteTarget: versionId });
    await workers.activate(name, versionId, () => ledger.save({ siteTarget: null }));
    siteTarget = versionId;
  }
  if (!expectedSite && siteTarget) {
    expectedSite = await workers.resolveActivation(name, siteTarget, "only");
    ledger.save({ siteTarget: null, siteBinding: expectedSite });
  }
  await workers.verify(name, expectedSite);
  if (!installed) await workers.verify(runtimeName);
  const { stateDirectory, staffToken } = ledger;
  let database = ledger.state.database;
  if (!database) {
    database = await host.provisionDatabase({ accountId, name, stateDirectory });
    ledger.save({ database });
  }

  let runtime = installed;
  if (!runtime) {
    if (!settings || source === undefined) throw new Error("No live Runtime to roll back against.");
    const runId = randomUUID();
    const trusted = {
      project: name,
      staffOrigin: new URL(staff).origin,
      siteOrigin: new URL(site).origin,
      name: runtimeName,
      source,
      owner,
      databaseId: database.databaseId,
      ...(await host.provisionBuckets({ accountId, name, stateDirectory }, build.config)),
      config: build.config,
      ...runtimeSecrets(build.config, stateDirectory),
      ...settings.providers,
      staffToken,
      runId,
    };
    const versionId = await host.stageRuntime(auth, trusted);
    await workers.verify(runtimeName);
    runtime = {
      id: null,
      versionId,
      runId,
      buildId: build.id,
      ...settings.identity(staffToken),
      ...(build.config.auth && { siteAuth: true }),
    };
    ledger.save({ runtime });
    await workers.activate(runtimeName, versionId, () => ledger.save({ runtime: null }));
  }
  const scheduled = hasScheduledWork(build.config);
  const configureRuntime = () =>
    host.configureWorker(auth, {
      name: runtimeName,
      schedules: scheduled ? ["* * * * *"] : [],
    });
  let deployedRuntime: Deployment;
  if (runtime.id) {
    deployedRuntime = { id: runtime.id, versionId: runtime.versionId };
    await workers.verify(runtimeName, deployedRuntime);
  } else {
    deployedRuntime = await workers.resolveActivation(runtimeName, runtime.versionId, "only");
    await configureRuntime();
    ledger.save({ runtime: { ...runtime, id: deployedRuntime.id } });
  }
  const { runId } = runtime;
  await workers.initialize(runId);
  const schema = await prepareSchema(host.fetch, staff, headers, baseline, build, current?.schema);
  const selection = { buildId: build.id, ...(schema && { schema }) };
  let live: Deployment;
  const retry = current?.unconfirmed && current.buildId === build.id;
  const history = retry ? releases.slice(0, -1) : releases;
  const deployment = ledger.deployment + (retry ? 0 : 1);
  const release = build.id + ":" + deployment;
  deployedRuntime = await prepareWorkflows(
    ledger,
    workers,
    host,
    build,
    deployedRuntime,
    expectedSite,
  );
  if (ledger.state.runtime?.workflows)
    await selectWorkflows(host, workers, "verify", build, deployment, deployedRuntime.versionId);
  if (retry) {
    live = { versionId: current.versionId, id: current.id };
  } else {
    const siteOptions = { name, owner, build, service: runtimeName, release, schema };
    const versionId = await host.stageSite(
      auth,
      previous ? { ...siteOptions, previous } : siteOptions,
    );
    await workers.verify(runtimeName, deployedRuntime);
    await workers.verify(name, expectedSite);
    // An interrupted activation can still go live. Keep its version pinned until readback.
    const pending = { versionId, ...selection };
    ledger.save({ switching: "build" in options ? pending : { ...pending, rollback: true } });
    async function cancel() {
      await workers.transition("cancel");
      ledger.save({ switching: null });
    }
    try {
      await workers.transition("begin");
    } catch (error) {
      await cancel();
      throw error;
    }
    await workers.activate(name, versionId, cancel);
    live = await workers.resolveActivation(name, versionId);
  }
  if (!releases.some((entry) => !entry.unconfirmed)) await host.configureWorker(auth, { name });
  await verifyAssets({ site, build, fetch: host.fetch });
  const confirmed = await workers.confirm(build.id, runId, live, deployedRuntime);
  await openStudio(build, release);
  if (ledger.state.runtime?.workflows)
    await selectWorkflows(host, workers, "activate", build, deployment, deployedRuntime.versionId);
  else if (baseline && (current?.unconfirmed || hasScheduledWork(baseline.config) !== scheduled))
    await configureRuntime();
  ledger.save({
    runtime: {
      ...(verified ?? runtime),
      ...deployedRuntime,
      ...(ledger.state.runtime?.workflows && { workflows: true }),
    },
    siteBinding: null,
    siteTarget: null,
    switching: null,
    releases: [...history, { ...live, ...selection }],
  });
  return { ...confirmed, ...database, deployment: ledger.deployment };
}
