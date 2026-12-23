import { probe } from "@repo/deploy";
import { configureWorker, installWorkflow, stageRuntimeUpgrade } from "@repo/publish-worker";
import type { ReleaseBuild } from "@repo/release-format";
import {
  sameWorkflowRevision,
  workflowCatalogueSchema,
  workflowRevisions,
  type WorkflowRevision,
} from "@repo/workflow-protocol";

import type { Deployment, openLedger } from "./ledger.ts";
import type { connect, workerHost } from "./workers.ts";

export const workflowHost = { configureWorker, installWorkflow, stageRuntimeUpgrade };
type Host = typeof workflowHost & typeof workerHost;
type Workers = Awaited<ReturnType<typeof connect>>;
type Ledger = ReturnType<typeof openLedger>;

export async function finishWorkflowBindings(ledger: Ledger, workers: Workers, host: Host) {
  const { runtime, upgrading } = ledger.state;
  if (!runtime || !upgrading?.bindingsOnly) throw new Error("No pending workflow bindings.");
  const live = await workers.confirmRuntime(runtime.runId, upgrading);
  await host.configureWorker(workers.auth, { name: workers.runtimeName, schedules: ["* * * * *"] });
  await workers.verify(workers.runtimeName, live);
  ledger.save({ runtime: { ...runtime, ...live, workflows: true }, upgrading: null });
  return live;
}

export async function selectWorkflows(
  host: Pick<Host, "fetch">,
  workers: Workers,
  action: "verify" | "activate",
  build: ReleaseBuild,
  deployment: number,
  versionId: string,
) {
  const active = workflowRevisions(build.workflows ?? []);
  await probe(
    host.fetch,
    new URL("/workflow-catalogue/" + action, workers.staff),
    {
      method: "POST",
      headers: { ...workers.headers, "X-Pakshi-Version": versionId },
      body: JSON.stringify({ active, deployment }),
    },
    String(deployment),
  );
}

export async function prepareWorkflows(
  ledger: Ledger,
  workers: Workers,
  host: Host,
  build: ReleaseBuild,
  live: Deployment,
  site: Deployment | undefined,
) {
  const { runtime, name, owner } = ledger.state;
  if (!runtime?.workflows && !build.workflows?.length) return live;
  const { auth, runtimeName, staff, headers } = workers;
  const response = await host.fetch(new URL("/workflow-catalogue", staff), {
    headers: runtime?.workflows ? { ...headers, "X-Pakshi-Version": live.versionId } : headers,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) throw new Error("Upgrade the Runtime before publishing workflows.");
  if (!response.ok || (runtime?.workflows && response.status === 204))
    throw new Error("The installed Runtime could not confirm its workflow catalogue.");
  const current =
    response.status === 204 ? undefined : workflowCatalogueSchema.parse(await response.json());
  if (current && current.environment !== runtimeName)
    throw new Error("The workflow catalogue belongs to a different Runtime.");

  // Starts on the live release can still arrive while the new bindings propagate.
  const required = new Map<string, WorkflowRevision>();
  const revisions = new Set<string>();
  const active = workflowRevisions(build.workflows ?? []);
  for (const pin of [...active, ...(current?.active ?? []), ...(current?.required ?? [])]) {
    if (pin.sdk !== "modules-v2") throw new Error(`Unsupported workflow SDK: ${pin.sdk}.`);
    required.set(pin.name + ":" + pin.revision, pin);
    revisions.add(pin.revision);
  }
  for (const revision of revisions) {
    const bundle = build.workflows?.find((entry) => entry.revision === revision);
    await host.installWorkflow(auth, {
      owner,
      runtime: runtimeName,
      revision,
      bytes: bundle?.bytes,
    });
  }
  const workflows = [...required.values()];
  if (
    current &&
    workflows.every((pin) => current.bindings.some((entry) => sameWorkflowRevision(entry, pin)))
  )
    return live;

  const source = await host.readRuntimeSource(auth, runtimeName, live.versionId);
  const versionId = await host.stageRuntimeUpgrade(auth, {
    name: runtimeName,
    project: name,
    forms: Boolean(build.config.forms),
    hasContent: Boolean(build.config.content),
    versionId: live.versionId,
    source,
    workflows,
  });
  await workers.verify(name, site);
  await workers.verify(runtimeName, live);
  ledger.save({ upgrading: { versionId, id: null, bindingsOnly: true } });
  await workers.activate(runtimeName, versionId, () => ledger.save({ upgrading: null }));
  return finishWorkflowBindings(ledger, workers, host);
}
