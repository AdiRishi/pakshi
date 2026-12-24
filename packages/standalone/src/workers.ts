import { probe } from "@repo/deploy";
import { cloudflareToken } from "@repo/provision";
import {
  activeDeployment,
  activateWorker,
  cloudflare,
  CloudflareError,
  getSubdomain,
  readRuntimeSource,
} from "@repo/publish-worker";
import * as Schema from "effect/Schema";

import { openLedger, verifyDeployment, type Deployment, type Target } from "./ledger.ts";

export const workerHost = {
  cloudflareToken,
  activeDeployment,
  activateWorker,
  cloudflare,
  getSubdomain,
  readRuntimeSource,
  fetch,
};

const parseDatabase = Schema.decodeUnknownSync(
  Schema.Struct({ uuid: Schema.NonEmptyString, name: Schema.NonEmptyString }),
);

export async function connect(ledger: ReturnType<typeof openLedger>, host: typeof workerHost) {
  const { accountId, name, owner, database } = ledger.state;
  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  const runtimeName = name + "-runtime";
  const subdomain = await host.getSubdomain(auth);
  if (!/^[a-z0-9-]+$/u.test(subdomain)) throw new Error("Invalid workers.dev subdomain.");
  const site = `https://${name}.${subdomain}.workers.dev/`;
  const staff = `https://${runtimeName}.${subdomain}.workers.dev/`;
  const headers = { authorization: `Bearer ${ledger.staffToken}` };

  async function verifyDatabase() {
    if (!database) return;
    const existing = parseDatabase(
      await host.cloudflare(auth, `/d1/database/${encodeURIComponent(database.databaseId)}`),
    );
    if (existing.uuid !== database.databaseId || existing.name !== database.databaseName)
      throw new Error("The deployment's database has changed.");
  }

  async function verify(worker: string, expected?: Deployment) {
    verifyDeployment(worker, await host.activeDeployment(auth, worker, owner), expected);
  }

  async function activate(worker: string, versionId: string, rejected: () => void | Promise<void>) {
    try {
      await host.activateWorker(auth, { name: worker, versionId });
    } catch (error) {
      if (error instanceof CloudflareError && error.rejected) await rejected();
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

  async function transition(action: "begin" | "confirm" | "cancel") {
    const { switching, releases, runtime } = ledger.state;
    if (!switching) return;
    const revision = switching.schema;
    if (!runtime?.workflows && releases.at(-1)?.schema === revision) return;
    const version = switching.versionId;
    const body = JSON.stringify({ version, revision, deployment: ledger.deployment + 1 });
    await probe(
      host.fetch,
      new URL("/schema/" + action, staff),
      {
        method: "POST",
        headers: runtime?.workflows
          ? { ...headers, "X-Pakshi-Version": runtime.versionId }
          : headers,
        body,
      },
      revision,
    );
  }

  async function initialize(runId: string, versionId?: string) {
    // During propagation the previous Worker can still report the same run ID.
    const target = versionId ? { ...headers, "X-Pakshi-Version": versionId } : headers;
    await probe(
      host.fetch,
      new URL("/initialize", staff),
      { headers: target, method: "POST" },
      versionId ? runId + ":" + versionId : runId,
    );
    await probe(host.fetch, new URL("/modules", staff), { headers });
  }

  async function confirmRuntime(
    runId: string,
    pending: NonNullable<typeof ledger.state.upgrading>,
  ) {
    const live = await resolveActivation(runtimeName, pending.versionId);
    if (pending.id)
      verifyDeployment(runtimeName, live, { id: pending.id, versionId: pending.versionId });
    else ledger.save({ upgrading: { ...pending, ...live } });
    await initialize(runId, live.versionId);
    return live;
  }

  async function confirm(buildId: string, runId: string, live: Deployment, runtime: Deployment) {
    await probe(host.fetch, new URL("/api/ready", site), {}, buildId + ":" + runId);
    await probe(host.fetch, new URL(site), {});
    await verify(name, live);
    await verify(runtimeName, runtime);
    return {
      accountId,
      name,
      buildId,
      site,
      staff,
      headerFile: ledger.headerFile,
      stateDirectory: ledger.stateDirectory,
      runId,
      runtimeVersion: runtime.versionId,
      siteVersion: live.versionId,
    };
  }

  return {
    auth,
    runtimeName,
    site,
    staff,
    headers,
    verify,
    verifyDatabase,
    activate,
    resolveActivation,
    initialize,
    confirmRuntime,
    transition,
    confirm,
  };
}

/** Connects to the Runtime of a finished deployment, once Cloudflare confirms that it is live. */
export async function openRuntime(
  resources: DisposableStack,
  target: Target,
  host: typeof workerHost,
) {
  const ledger = openLedger(resources, target, "existing");
  const { runtime, upgrading } = ledger.state;
  if (!runtime?.id || upgrading)
    throw new Error("Finish the deployment or the Runtime upgrade first.");
  const { staff, runtimeName, verify, headers } = await connect(ledger, host);
  await verify(runtimeName, { id: runtime.id, versionId: runtime.versionId });
  return { ledger, staff, headers };
}
