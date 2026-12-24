import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { workflowWorkerName } from "@repo/publish-worker";
import { encodeBuild, sealBuild, workflowBundle } from "@repo/release-format";
import { simulatedWorker } from "@repo/runtime-assembly";
import { deploy, reconcile, rollback, upgrade } from "@repo/standalone";
import { workflowBindingName, workflowInstanceId } from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareWorkerConfig } from "miniflare";

import { cloud, publish, runtimeNamed, runtimeSource, save, target } from "./host.ts";

function booking(hours: number) {
  const bundle = workflowBundle(
    "booking",
    Buffer.from(`
    import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run({payload}, step) {
        const input = await this.env.RUNTIME.workflowInput(payload);
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        return { booking: input, hours: ${hours} };
      }
    }
  `),
  );
  const build = sealBuild({ ...save(`terms-${hours}`), workflows: [bundle] });
  writeFileSync(join(".pakshi/builds", build.id), encodeBuild(build));
  return { ...publish(build), revision: bundle.revision };
}

await test("binding changes keep the installed source, including across an upgrade and rollback", async (context) => {
  const { host, workflow, sources } = cloud(context);
  const initial = await deploy(publish(save("map")), host);
  const first = booking(48);
  const before = await deploy({ ...first, runtimeSource: runtimeNamed("new CLI") }, host);
  assert.equal(before.runId, initial.runId);
  assert.ok(sources.get(before.runtimeVersion)?.includes("trusted"));
  assert.equal(workflow.active[0]?.revision, first.revision);
  workflow.required = workflow.active;
  const changed = booking(24);
  const after = await deploy(changed, host);
  assert.equal(workflow.active[0]?.revision, changed.revision);
  assert.equal(workflow.deployment, after.deployment);
  const upgraded = await upgrade(
    { ...changed, runtimeSource: runtimeNamed("upgraded Runtime") },
    host,
  );
  const third = await deploy(booking(12), host);
  assert.ok(sources.get(third.runtimeVersion)?.includes("upgraded Runtime"));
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

await test(
  "a pending site switch holds only fresh starts until confirmation or reconciliation",
  { timeout: 45_000 },
  async (context) => {
    const { host, workflow, sources } = cloud(context);
    const initial = publish(save("map"));
    const release = await deploy({ ...initial, runtimeSource: await runtimeSource() }, host);
    const authorization = readFileSync(release.headerFile, "utf8").slice("Authorization: ".length);
    const origin = new URL(release.staff).origin;
    const environment = "walks-runtime";
    const settings = {
      token: authorization.slice("Bearer ".length),
      staffSecret: randomUUID(),
      formReplaySecret: randomUUID(),
      runId: release.runId,
      siteOrigin: new URL(release.site).origin,
    };
    function installation(version: string) {
      const source = sources.get(version);
      assert.ok(source);
      const runtime = simulatedWorker(source, initial.build.config, settings);
      const env = runtime.env;
      assert.ok(env);
      env.STAFF_PROJECT = { type: "text", value: target.name };
      env.STAFF_ORIGIN = { type: "text", value: origin };
      env.PAKSHI_VERSION = { type: "json", value: { id: version } };
      const workers = [{ config: runtime }];
      const pins = workflow.bindings.get(version);
      if (pins) {
        env.WORKFLOW_ENVIRONMENT = { type: "text", value: environment };
        env.WORKFLOW_REVISIONS = { type: "json", value: [...pins] };
        for (const pin of pins) {
          const { revision } = pin;
          const name = workflowWorkerName(environment, revision);
          env[workflowBindingName(pin)] = {
            type: "workflow",
            worker: name,
            exportName: "SiteWorkflow",
            name,
          };
          const bytes = workflow.bundles.get(revision);
          assert.ok(bytes);
          const config: MiniflareWorkerConfig = {
            name,
            compatibilityDate: "2026-12-01",
            manifest: {
              mainModule: "worker.mjs",
              modulesRoot: process.cwd(),
              modules: {
                "worker.mjs": { type: "esm", contents: Buffer.from(bytes).toString("utf8") },
              },
            },
            exports: { SiteWorkflow: { type: "workflow", name } },
            env: {
              RUNTIME: {
                type: "worker",
                worker: runtime.name,
                exportName: "WorkflowOperations",
                props: { revision },
              },
            },
          };
          workers.push({ config });
        }
      }
      return { cf: false as const, enableDevRegistry: false, host: "127.0.0.1", port: 0, workers };
    }
    const runtime = new Miniflare(installation(release.runtimeVersion));
    await using cleanup = new AsyncDisposableStack();
    cleanup.defer(() => runtime.dispose());
    const dispatch = host.fetch;
    host.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).origin !== origin) return dispatch(input, init);
      const response = await runtime.dispatchFetch(request.url, {
        method: request.method,
        headers: [...request.headers],
        body: request.body && (await request.text()),
      });
      return new Response(response.body && (await response.text()), { status: response.status });
    };
    const activate = host.activateWorker;
    let interruption: "lost" | "unsent" | undefined;
    host.activateWorker = async (auth, worker) => {
      if (worker.name === environment) await runtime.setOptions(installation(worker.versionId));
      else if (interruption === "unsent") throw new Error("activation not sent");
      await activate(auth, worker);
      if (worker.name === target.name && interruption === "lost")
        throw new Error("lost site reply");
    };
    const start = (key: string) =>
      host.fetch(origin + "/workflows", {
        method: "POST",
        headers: { authorization },
        body: JSON.stringify({ name: "booking", key, input: key }),
      });
    const read = Schema.decodeUnknownSync(
      Schema.Struct({ id: Schema.String, revision: Schema.String }),
    );
    const first = booking(48);
    await deploy(first, host);
    const early = read(await (await start("early")).json());
    const next = booking(24);
    interruption = "lost";
    await assert.rejects(deploy(next, host), /lost site reply/u);
    assert.equal((await start("later")).status, 409);
    assert.deepEqual(read(await (await start("early")).json()), early);
    const path = origin + "/workflows/" + early.id;
    const signal = await host.fetch(path + "/signals", {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify({ type: "approval", payload: true }),
    });
    assert.equal(signal.status, 200);
    await using instance = await runtime.unsafeIntrospectWorkflowInstance(
      workflowWorkerName(environment, early.revision),
      "SiteWorkflow",
      workflowInstanceId({ environment, id: early.id }),
    );
    await instance.waitForStatus("complete");
    const report = await host.fetch(path, { headers: { authorization } });
    assert.deepEqual(
      Schema.decodeUnknownSync(Schema.Struct({ output: Schema.Json }))(await report.json()).output,
      { booking: "early", hours: 48 },
    );
    interruption = undefined;
    await deploy(next, host);
    assert.equal(read(await (await start("later")).json()).revision, next.revision);
    interruption = "unsent";
    await assert.rejects(deploy(first, host), /activation not sent/u);
    assert.equal((await start("last")).status, 409);
    const pending = await reconcile(target, host);
    assert.equal(pending.status, "pending");
    await reconcile({ ...target, confirmNotSent: target.name + "/" + pending.versionId }, host);
    assert.equal(read(await (await start("last")).json()).revision, next.revision);
  },
);
