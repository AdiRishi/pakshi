import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

import { createControl } from "@repo/cloud-client";
import { runtimeName } from "@repo/domains";
import { releaseId } from "@repo/module-plan";
import { sealBuild } from "@repo/release-format";
import { assembleRuntime } from "@repo/runtime-assembly";
import { buildWorkflows } from "@repo/site-build";
import { Miniflare, type MiniflareWorkerConfig } from "miniflare";
import { z } from "zod";

import { bundle } from "../../src/host.ts";

const target = { project: "walks", environment: "production" } as const;
const attempt = randomUUID();
const original = runtimeName(target);
const updated = runtimeName(target, attempt);
const ready = "a".repeat(64);
const owner = "team";
const approved = "host";
const hostname = "walks.example.com";
const origin = "https://control";
const config = {
  modules: [{ id: "email", runtime: "@pakshi/email-runtime", options: {} }],
};

async function build(hours: number) {
  const source = readFileSync(
    new URL("../../../../examples/reservations/src/workflows/terms.ts", import.meta.url),
    "utf8",
  ).replace("const hours = 48", "const hours = " + hours);
  const root = process.cwd();
  using directory = mkdtempDisposableSync(resolve(".terms-"));
  process.chdir(directory.path);
  try {
    mkdirSync("src/workflows", { recursive: true });
    writeFileSync("src/workflows/terms.ts", source);
    writeFileSync(
      "pakshi.config.ts",
      'import { defineSite, workflow } from "pakshi"; export default defineSite({ workflows: { terms: workflow() } });',
    );
    const { workflows } = await buildWorkflows(["terms"]);
    return sealBuild({
      config,
      mainModule: "site.mjs",
      modules: [{ path: "site.mjs", bytes: Buffer.from("export default {}") }],
      assets: [],
      source: [
        "AGENTS.md",
        "pnpm-lock.yaml",
        "package.json",
        "pakshi.config.ts",
        "src/workflows/terms.ts",
      ].map((path) => ({ path, bytes: Buffer.from(path.endsWith("terms.ts") ? source : "test") })),
      workflows,
    });
  } finally {
    process.chdir(root);
  }
}

function worker(
  name: string,
  source: string,
  env: MiniflareWorkerConfig["env"],
  exports?: MiniflareWorkerConfig["exports"],
) {
  const config: MiniflareWorkerConfig = {
    name,
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    manifest: {
      mainModule: "worker.mjs",
      modulesRoot: process.cwd(),
      modules: { "worker.mjs": { type: "esm", contents: source } },
    },
    env,
    exports,
  };
  return { config };
}

async function installation() {
  const [api, runtime, host] = await Promise.all([
    bundle("apps/cloud-api/src/index.ts"),
    bundle("packages/runtime-worker/src/index.ts").then((source) =>
      assembleRuntime(source, config),
    ),
    bundle("apps/workflow-host/src/index.ts"),
  ]);
  const runtimes = { type: "worker", worker: "namespace", exportName: "Runtimes" } as const;
  const code = { type: "r2", name: "workflow-code" } as const;
  const runtimeWorker = (name: string, runtimeAttempt?: string) =>
    worker(name, runtime, {
      DB: { type: "d1", id: "walks" },
      JOBS: { type: "queue", name: "jobs" },
      MODE: { type: "text", value: "simulated" },
      CONFIG: {
        type: "json",
        value: config,
      },
      RUN_ID: { type: "text", value: "walks" },
      STAFF_TOKEN: { type: "text", value: "private" },
      MODULE_SECRET: { type: "text", value: "f".repeat(64) },
      SITE_ORIGIN: { type: "text", value: "https://walks.example.com" },
      FILES: { type: "r2", name: "files" },
      LIMITER: { type: "rate-limit", namespace: "limits", simple: { limit: 20, period: 60 } },
      WORKFLOW_ENVIRONMENT: { type: "text", value: original },
      WORKFLOW_HOST: {
        type: "worker",
        worker: "host",
        props: { ...target, ...(runtimeAttempt && { runtimeAttempt }) },
      },
    });

  return new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      worker("control", api, {
        INSTALLATION: { type: "text", value: "club" },
        CONTROL: {
          type: "json",
          value: {
            operators: [{ id: owner, tokenHash: createHash("sha256").update(owner).digest("hex") }],
            projects: [{ ...target, owner, grants: [], hostname, accessDigest: "b".repeat(64) }],
          },
        },
        ACTIVATION_TOKEN: { type: "text", value: approved },
        RELEASES: { type: "r2", name: "releases" },
        STAFF_ORIGIN: { type: "text", value: origin },
        STAFF_TOKENS: { type: "text", value: JSON.stringify({ walks: "private" }) },
        STAFF_DB: { type: "d1", id: "staff" },
        PRODUCTION_SITES: { type: "worker", worker: "namespace", exportName: "Sites" },
        PRODUCTION_RUNTIMES: runtimes,
        PRODUCTION_WORKFLOW_CODE: code,
      }),
      worker(
        "host",
        host,
        {
          ENVIRONMENT: { type: "text", value: "production" },
          LOADER: { type: "worker-loader" },
          LIMITS: { type: "json", value: { cpuMs: 100, subRequests: 50 } },
          WORKFLOW_CODE: code,
          RUNTIMES: runtimes,
          WORKFLOWS: {
            type: "workflow",
            name: "host",
            worker: "host",
            exportName: "DynamicWorkflow",
          },
        },
        { DynamicWorkflow: { type: "workflow", name: "host" } },
      ),
      runtimeWorker(original),
      runtimeWorker(updated, attempt),
      worker(
        "namespace",
        `
        import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
        class InterruptedRelease extends RpcTarget {
          constructor(runtime) { super(); this.runtime = runtime; }
          fetch(request) {
            if (new URL(request.url).pathname === "/workflow-catalogue/activate")
              return new Response("Unavailable", { status: 503 });
            return this.runtime.fetch(request);
          }
          managedStaff(release, request) { return this.runtime.managedStaff(release, request); }
        }
        export class Runtimes extends WorkerEntrypoint {
          async get(name) {
            if (name === "${original}") {
              if (await this.env.FAULTS.head("interrupt")) return new InterruptedRelease(this.env.ORIGINAL);
              return this.env.ORIGINAL;
            }
            if (name === "${updated}") return this.env.UPDATED;
            throw new Error("Wrong runtime");
          }
        }
        class Site extends RpcTarget {
          fetch() { return new Response("${ready}"); }
        }
        export class Sites extends WorkerEntrypoint {
          get() { return new Site(); }
        }
      `,
        {
          FAULTS: { type: "r2", name: "faults" },
          ORIGINAL: { type: "worker", worker: original },
          UPDATED: { type: "worker", worker: updated },
        },
      ),
    ],
  });
}

async function releaseSite(t: TestContext) {
  const first = await build(48);
  const second = await build(24);
  const mf = await installation();
  t.after(() => mf.dispose());
  async function send(request: Request) {
    const result = await mf.dispatchFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      body: request.body && (await request.arrayBuffer()),
    });
    return new Response(result.body && (await result.arrayBuffer()), {
      status: result.status,
      headers: [...result.headers],
    });
  }
  const api = createControl(origin, owner, send);
  async function staff(
    path: string,
    body?: z.core.util.JSONType,
    headers?: Record<string, string>,
  ) {
    const response = await send(
      new Request(origin + "/projects/walks/staff/" + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + owner, ...headers },
        body: body ? JSON.stringify(body) : null,
      }),
    );
    if (!response.ok)
      throw new Error(`${path} failed with ${response.status} ${await response.text()}`);
    return response;
  }
  const start = async (key: string) =>
    z
      .object({ id: z.uuidv4(), revision: z.string() })
      .parse(
        await (await staff("workflows", { name: "terms", key, input: { bookingId: key } })).json(),
      );
  const { id: schema } = await releaseId(first.config);
  const plan = {
    owner,
    schema,
    hostname,
    environment: target.environment,
    deployment: 0,
    buildId: first.id,
    expectedReady: ready,
    attempt: randomUUID(),
  };
  await api.upload("walks", first);
  assert.equal(await (await staff("initialize", {})).text(), "walks");
  assert.equal(
    await (
      await staff("schema/prepare", JSON.parse(JSON.stringify(first.config)), {
        "X-Pakshi-Activation": approved,
      })
    ).text(),
    schema,
  );
  await api.activate("walks", plan, approved);
  return { api, mf, start, staff, plan, second };
}

await test(
  "a managed upgrade and site release preserve the waiting instance on the original terms",
  { timeout: 60_000 },
  async (t) => {
    const { api, start, staff, plan, second } = await releaseSite(t);
    const early = await start("early");
    const upgrade = { ...plan, deployment: 1, attempt, upgradeRuntime: true as const };
    assert.equal(await api.initializeRuntime("walks", upgrade, approved), "walks");
    assert.equal((await api.activate("walks", upgrade, approved)).runtime, updated);
    await api.upload("walks", second);
    await api.activate(
      "walks",
      { ...plan, deployment: 2, attempt: randomUUID(), buildId: second.id },
      approved,
    );
    assert.deepEqual(await start("early"), early);
    const late = await start("late");
    assert.notEqual(early.revision, late.revision);
    const listed = z
      .object({ runs: z.array(z.object({ key: z.string(), revision: z.string() })) })
      .parse(await (await staff("workflows?state=open")).json());
    assert.deepEqual(listed.runs, [
      { key: "late", revision: late.revision },
      { key: "early", revision: early.revision },
    ]);
    for (const [run, bookingId, hours] of [
      [early, "early", 48],
      [late, "late", 24],
    ] as const) {
      const path = "workflows/" + run.id;
      await staff(path + "/signals", { type: "staff-decision", payload: { approved: true } });
      const read = async () =>
        z
          .object({ status: z.string(), output: z.json().optional() })
          .parse(await (await staff(path)).json());
      let report = await read();
      for (let retry = 0; retry < 100 && report.status !== "complete"; retry++) {
        await setTimeout(50);
        report = await read();
      }
      assert.equal(report.status, "complete");
      assert.deepEqual(report.output, { bookingId, hours });
    }
  },
);

await test("a withdrawn implementation blocks a release until the old run has stopped", async (t) => {
  const { api, mf, start, staff, plan, second } = await releaseSite(t);
  const early = await start("early");
  const code = await mf.getR2Bucket("PRODUCTION_WORKFLOW_CODE", "control");
  const [file] = (await code.list()).objects;
  assert.ok(file);
  await code.delete(file.key);
  await api.upload("walks", second);
  const next = { ...plan, buildId: second.id, attempt: randomUUID(), deployment: 1 };
  await assert.rejects(
    api.activate("walks", next, approved),
    /could not confirm the selected workflows/u,
  );
  assert.equal((await api.current("walks")).route?.buildId, plan.buildId);
  const report = z
    .object({ revision: z.string(), status: z.string() })
    .parse(await (await staff("workflows/" + early.id)).json());
  assert.deepEqual(report, { revision: early.revision, status: "missing_code" });
  assert.equal((await api.activate("walks", next, approved)).buildId, second.id);
  assert.notEqual((await start("late")).revision, early.revision);
});

await test("recovery selects the winning R2 release after a lost D1 activation", async (t) => {
  const { api, mf, start, staff, plan, second } = await releaseSite(t);
  await api.upload("walks", second);
  const faults = await mf.getR2Bucket("FAULTS", "namespace");
  await faults.put("interrupt", "1");
  const next = { ...plan, buildId: second.id, attempt: randomUUID(), deployment: 1 };
  await assert.rejects(
    api.activate("walks", next, approved),
    /could not confirm the selected workflows/u,
  );
  assert.equal((await api.current("walks")).route?.buildId, second.id);
  await assert.rejects(start("next"), /409/u);
  await faults.delete("interrupt");
  await assert.rejects(staff("workflow-catalogue/recover", {}), /403/u);
  await (await mf.getWorker("control")).scheduled();
  const run = await start("next");
  assert.equal(run.revision, second.workflows?.[0]?.revision);
});
