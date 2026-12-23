import { createHash, randomUUID } from "node:crypto";

import { checkCompatibility, probe, verifyAssets } from "@repo/deploy";
import { checkEmail, type EmailRoute } from "@repo/email-provider";
import { hasScheduledWork } from "@repo/module-plan";
import { cloudflareToken, provisionDatabase, provisionBuckets } from "@repo/provision";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import {
  activeDeployment,
  activateWorker,
  checkAuthSender,
  checkWebhook,
  cloudflare,
  CloudflareError,
  configureWorker,
  getSubdomain,
  stageRuntime,
  stageSite,
  stageSiteTarget,
  type WebhookSettings,
} from "@repo/publish-worker";
import type { ReleaseBuild } from "@repo/release-format";
import { loadBuild } from "@repo/site-build";
import * as Schema from "effect/Schema";

import { openLedger, verifyDeployment, type Deployment, type Target } from "./ledger.ts";

const cloudflareHost = {
  cloudflareToken,
  provisionDatabase,
  provisionBuckets,
  activeDeployment,
  activateWorker,
  cloudflare,
  configureWorker,
  getSubdomain,
  stageRuntime,
  stageSite,
  stageSiteTarget,
  fetch,
};

interface Publish extends Target {
  build: ReleaseBuild;
  runtimeSource: string;
  mode: "production" | "simulated";
  email?: EmailRoute;
  webhook?: WebhookSettings | undefined;
  authEmailFrom?: string | undefined;
}
interface Rollback extends Target {
  buildId?: string;
}

export async function deploy(options: Publish, host = cloudflareHost) {
  checkEmail({ ...options, notify: options.build.config.forms?.notify });
  const runtime = { ...options, config: options.build.config };
  const authEmailFrom = checkAuthSender(runtime);
  const webhook = checkWebhook(runtime);
  return release({ ...options, authEmailFrom, webhook }, host);
}

export function rollback(options: Rollback, host = cloudflareHost) {
  return release(options, host);
}

function fingerprint(options: Publish) {
  const { runtimeSource, mode, email } = options;
  const settings = [runtimeSource, mode, email?.from, email?.to, email?.destination];
  if (options.authEmailFrom) settings.push(options.authEmailFrom);
  if (options.webhook)
    settings.push(options.webhook.destination, options.webhook.url, options.webhook.secret);
  return createHash("sha256").update(JSON.stringify(settings)).digest("hex");
}

const parseDatabase = Schema.decodeUnknownSync(
  Schema.Struct({ uuid: Schema.NonEmptyString, name: Schema.NonEmptyString }),
);

async function release(options: Publish | Rollback, host: typeof cloudflareHost) {
  using resources = new DisposableStack();
  const ledger = openLedger(resources, options);
  const { accountId, name } = options;
  const { owner, switching } = ledger.state;
  let runtime = ledger.state.runtime;
  if ("build" in options && runtime && runtime.fingerprint !== fingerprint(options)) {
    throw new Error(
      "The Runtime or its provider settings have changed. Keep the deployed Runtime and settings for a site release.",
    );
  }
  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  const runtimeName = `${name}-runtime`;
  const subdomain = await host.getSubdomain(auth);
  if (!/^[a-z0-9-]+$/u.test(subdomain)) throw new Error("Invalid workers.dev subdomain.");
  const site = `https://${name}.${subdomain}.workers.dev/`;
  const staff = `https://${runtimeName}.${subdomain}.workers.dev/`;

  async function verify(worker: string, expected?: Deployment) {
    verifyDeployment(worker, await host.activeDeployment(auth, worker, owner), expected);
  }

  async function activate(worker: string, versionId: string, rejected: () => void) {
    try {
      await host.activateWorker(auth, { name: worker, versionId });
    } catch (error) {
      if (
        error instanceof CloudflareError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        error.status !== 499
      ) {
        rejected();
      }
      throw error;
    }
  }

  async function resolveActivation(worker: string, versionId: string, history?: "only") {
    const live = await host.activeDeployment(auth, worker, owner, history);
    if (live?.versionId !== versionId) {
      throw new Error(
        `Activation of ${worker} version ${versionId} is unresolved. Retry after Cloudflare confirms it. Run pakshi reconcile --account-id ${accountId} --name ${name} to check the pending activation.`,
      );
    }
    return live;
  }

  if (switching) {
    const live = await resolveActivation(name, switching.versionId);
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
  if (previous) checkCompatibility(previous, build);
  else if (runtime && runtime.buildId !== build.id)
    checkCompatibility(await loadBuild(runtime.buildId), build);
  let expectedSite: Deployment | undefined = current ?? ledger.state.siteBinding ?? undefined;
  let siteTarget = ledger.state.siteTarget;
  if (!expectedSite && !siteTarget && build.config.data) {
    await verify(name);
    await verify(runtimeName);
    const versionId = await host.stageSiteTarget(auth, name, owner);
    await verify(name);
    ledger.save({ siteTarget: versionId });
    await activate(name, versionId, () => ledger.save({ siteTarget: null }));
    siteTarget = versionId;
  }
  if (!expectedSite && siteTarget) {
    expectedSite = await resolveActivation(name, siteTarget, "only");
    ledger.save({ siteTarget: null, siteBinding: expectedSite });
  }
  await verify(name, expectedSite);
  if (!runtime) await verify(runtimeName);
  const { stateDirectory, headerFile, staffToken } = ledger;
  let database = ledger.state.database;
  if (!database) {
    database = await host.provisionDatabase({ accountId, name, stateDirectory });
    ledger.save({ database });
  } else {
    const existing = parseDatabase(
      await host.cloudflare(auth, `/d1/database/${encodeURIComponent(database.databaseId)}`),
    );
    if (existing.uuid !== database.databaseId || existing.name !== database.databaseName)
      throw new Error("The deployment's database has changed.");
  }

  if (!runtime) {
    if (!("build" in options)) throw new Error("No live Runtime to roll back against.");
    const runId = randomUUID();
    const trusted = {
      project: name,
      staffOrigin: new URL(staff).origin,
      siteOrigin: new URL(site).origin,
      mode: options.mode,
      name: runtimeName,
      source: options.runtimeSource,
      owner,
      databaseId: database.databaseId,
      ...(await host.provisionBuckets({ accountId, name, stateDirectory }, build.config)),
      config: build.config,
      ...runtimeSecrets(build.config, stateDirectory),
      authEmailFrom: options.authEmailFrom,
      webhook: options.webhook,
      staffToken,
      runId,
    };
    const versionId = await host.stageRuntime(
      auth,
      options.email ? { ...trusted, email: options.email } : trusted,
    );
    await verify(runtimeName);
    runtime = {
      id: null,
      versionId,
      runId,
      buildId: build.id,
      fingerprint: fingerprint(options),
      ...(build.config.auth && { siteAuth: true }),
    };
    ledger.save({ runtime });
    await activate(runtimeName, versionId, () => ledger.save({ runtime: null }));
  }
  let deployedRuntime: Deployment;
  if (runtime.id) {
    deployedRuntime = { id: runtime.id, versionId: runtime.versionId };
    await verify(runtimeName, deployedRuntime);
  } else {
    deployedRuntime = await resolveActivation(runtimeName, runtime.versionId, "only");
    await host.configureWorker(auth, {
      name: runtimeName,
      schedules: hasScheduledWork(build.config) ? ["* * * * *"] : [],
    });
    ledger.save({ runtime: { ...runtime, id: deployedRuntime.id } });
  }
  const { runId } = runtime;
  const headers = { authorization: `Bearer ${staffToken}` };
  await probe(host.fetch, new URL("/initialize", staff), { headers, method: "POST" }, runId);
  await probe(host.fetch, new URL("/modules", staff), { headers });
  let live: Deployment;
  const retry = current?.unconfirmed && current.buildId === build.id;
  const history = retry ? releases.slice(0, -1) : releases;
  const release = build.id + ":" + (history.length + 1);
  if (retry) {
    live = { versionId: current.versionId, id: current.id };
  } else {
    const siteOptions = { name, owner, build, service: runtimeName, release };
    const versionId = await host.stageSite(
      auth,
      previous ? { ...siteOptions, previous } : siteOptions,
    );
    await verify(runtimeName, deployedRuntime);
    await verify(name, expectedSite);
    // An interrupted activation can still go live. Keep its version pinned until readback.
    const pending = { versionId, buildId: build.id };
    ledger.save({ switching: "build" in options ? pending : { ...pending, rollback: true } });
    await activate(name, versionId, () => ledger.save({ switching: null }));
    live = await resolveActivation(name, versionId);
  }
  if (!releases.some((entry) => !entry.unconfirmed)) await host.configureWorker(auth, { name });
  await verifyAssets({ site, build, fetch: host.fetch });
  await probe(host.fetch, new URL("/api/ready", site), {}, build.id + ":" + runId);
  await probe(host.fetch, new URL(site), {});
  await verify(name, live);
  await verify(runtimeName, deployedRuntime);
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
  ledger.save({
    siteBinding: null,
    siteTarget: null,
    switching: null,
    releases: [...history, { ...live, buildId: build.id }],
  });
  return {
    accountId,
    name,
    deployment: ledger.state.releases.length,
    buildId: build.id,
    site,
    staff,
    headerFile,
    ...database,
    stateDirectory,
    runId,
    runtimeVersion: runtime.versionId,
    siteVersion: live.versionId,
  };
}
