import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { encodeBuild, sealBuild, workflowBundle } from "@repo/release-format";
import { deploy, reconcile, rollback, upgrade } from "@repo/standalone";

import { cloud, publish, save, target } from "./host.ts";

function booking(hours: number) {
  const bundle = workflowBundle("booking", Buffer.from(`export const hours = ${hours}`));
  const build = sealBuild({ ...save(`terms-${hours}`), workflows: [bundle] });
  writeFileSync(join(".pakshi/builds", build.id), encodeBuild(build));
  return { ...publish(build), revision: bundle.revision };
}

await test("binding changes keep the installed source, including across an upgrade and rollback", async (context) => {
  const { host, workflow, sources } = cloud(context);
  const initial = await deploy(publish(save("map")), host);
  const first = booking(48);
  const before = await deploy({ ...first, runtimeSource: "new CLI" }, host);
  assert.equal(before.runId, initial.runId);
  assert.equal(sources.get(before.runtimeVersion), "trusted");
  assert.equal(workflow.active[0]?.revision, first.revision);
  workflow.required = workflow.active;
  const changed = booking(24);
  const after = await deploy(changed, host);
  assert.equal(workflow.active[0]?.revision, changed.revision);
  assert.equal(workflow.deployment, after.deployment);
  const upgraded = await upgrade({ ...changed, runtimeSource: "upgraded Runtime" }, host);
  const third = await deploy(booking(12), host);
  assert.equal(sources.get(third.runtimeVersion), "upgraded Runtime");
  assert.equal(third.runId, upgraded.runId);
  assert.ok(
    workflow.bindings.get(third.runtimeVersion)?.some((pin) => pin.revision === first.revision),
  );
  const restored = await rollback({ ...target, buildId: first.build.id }, host);
  assert.equal(restored.runtimeVersion, third.runtimeVersion);
  assert.equal(workflow.active[0]?.revision, first.revision);
  assert.equal(workflow.deployment, restored.deployment);
});

await test("a lost binding activation reply resumes the exact version before switching the site", async (context) => {
  const { host, active, workflow } = cloud(context);
  const first = await deploy(booking(48), host);
  const previous = workflow.active;
  const activate = host.activateWorker;
  host.activateWorker = async (auth, worker) => {
    await activate(auth, worker);
    if (worker.name === "walks-runtime") throw new Error("lost acknowledgement");
  };
  const edited = booking(24);
  await assert.rejects(deploy(edited, host), /lost acknowledgement/u);
  const versionId = active.get("walks-runtime")?.versionId;
  assert.notEqual(versionId, first.runtimeVersion);
  assert.equal(active.get("walks")?.versionId, first.siteVersion);
  assert.deepEqual(workflow.active, previous);
  assert.deepEqual(await reconcile(target, host), {
    status: "pending",
    worker: "walks-runtime",
    versionId,
  });
  await assert.rejects(upgrade(edited, host), /interrupted site release/u);
  await assert.rejects(
    reconcile({ ...target, confirmNotSent: "walks-runtime/" + versionId }, host),
    /already active/u,
  );
  host.activateWorker = activate;
  const resumed = await deploy(edited, host);
  assert.equal(resumed.runtimeVersion, versionId);
  assert.equal(resumed.deployment, first.deployment + 1);
  assert.equal(workflow.active[0]?.revision, edited.revision);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
});

await test("a missing open revision blocks publication before the binding or site switch", async (context) => {
  const { host, active, workflow } = cloud(context);
  const first = booking(48);
  const live = await deploy(first, host);
  workflow.required = workflow.active;
  workflow.bundles.delete(first.revision);
  await assert.rejects(deploy(booking(24), host), /Missing retained code/u);
  assert.equal(active.get("walks-runtime")?.versionId, live.runtimeVersion);
  assert.equal(active.get("walks")?.versionId, live.siteVersion);
  assert.equal(workflow.active[0]?.revision, first.revision);
});
