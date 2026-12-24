import { createHash } from "node:crypto";

import {
  workflowInstanceId,
  workflowCodeKey,
  type ManagedWorkflowHost,
} from "@repo/workflow-protocol";
import { workflowEntry } from "@repo/workflow-protocol/definition";
import { build } from "esbuild";
import { Miniflare, Response, type MiniflareWorkerConfig } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import type Runtime from "../fixtures/runtime.ts";

async function bundle(path: string, hours?: number) {
  const { outputFiles } = await build({
    ...(hours
      ? { stdin: { contents: workflowEntry("./" + path), resolveDir: process.cwd() } }
      : { entryPoints: [path] }),
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    external: ["cloudflare:*"],
    define: hours ? { PAYMENT_HOURS: String(hours) } : {},
  });
  const file = outputFiles[0];
  if (!file) throw new Error("Missing Worker bundle.");
  return file.text;
}

const [host, runtime, first, second, isolation] = await Promise.all([
  bundle("src/index.ts"),
  bundle("tests/fixtures/runtime.ts"),
  bundle("tests/fixtures/booking.ts", 48),
  bundle("tests/fixtures/booking.ts", 24),
  bundle("tests/fixtures/isolation.ts"),
]);
const original = {
  name: "booking",
  revision: createHash("sha256").update(first).digest("hex"),
  sdk: "modules-v2",
};
const updated = {
  name: "booking",
  revision: createHash("sha256").update(second).digest("hex"),
  sdk: "modules-v3",
};
const id = "runtime-production-walks";
const managedName = "workflow-host";

function worker(
  name: string,
  contents: string,
  options: Pick<MiniflareWorkerConfig, "env" | "exports">,
) {
  const config: MiniflareWorkerConfig = {
    name,
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    manifest: {
      mainModule: "index.mjs",
      modulesRoot: process.cwd(),
      modules: { "index.mjs": { type: "esm", contents } },
    },
    ...options,
  };
  return { config };
}

function standalone(name: string, contents: string) {
  return worker(name, contents, {
    env: { RUNTIME: { type: "worker", worker: id, exportName: "WorkflowOperations" } },
    exports: { SiteWorkflow: { type: "workflow", name } },
  });
}

function managed(runtime: string, environment: "production" | "preview") {
  return {
    ...worker(managedName, host, {
      env: {
        ENVIRONMENT: { type: "text", value: environment },
        LIMITS: { type: "json", value: { cpuMs: 100, subRequests: 50 } },
        RUNTIMES: { type: "worker", worker: runtime, exportName: "Namespace" },
        WORKFLOWS: {
          type: "workflow",
          name: "dynamic",
          worker: managedName,
          exportName: "DynamicWorkflow",
        },
        WORKFLOW_CODE: { type: "r2", name: "code" },
        LOADER: { type: "worker-loader" },
      },
      exports: { DynamicWorkflow: { type: "workflow", name: "dynamic" } },
    }),
    dev: {
      outboundService: {
        type: "fetcher" as const,
        handler: () => new Response("available"),
      },
    },
  };
}

type Mode = "standalone" | "managed";

function installation(mode: Mode) {
  const api = worker(id, runtime, {
    env: {
      DB: { type: "d1", id },
      ID: { type: "text", value: id },
      ORIGINAL: { type: "json", value: original },
      UPDATED: { type: "json", value: updated },
      RUNTIME: { type: "worker", worker: id },
      ...(mode === "managed"
        ? {
            HOST: {
              type: "worker",
              worker: managedName,
              props: { project: "walks", environment: "production" },
            },
          }
        : {
            FIRST: { type: "workflow", worker: "first", name: "first", exportName: "SiteWorkflow" },
            SECOND: {
              type: "workflow",
              worker: "second",
              name: "second",
              exportName: "SiteWorkflow",
            },
          }),
    },
  });
  return {
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers:
      mode === "managed"
        ? [api, managed(id, "production")]
        : [api, standalone("first", first), standalone("second", second)],
  };
}

async function connect(mf: Miniflare) {
  const { RUNTIME } = await mf.getBindings<{ RUNTIME: Runtime }>(id);
  return RUNTIME;
}

async function startSite(mode: Mode) {
  const options = installation(mode);
  const mf = new Miniflare(options);
  onTestFinished(() => mf.dispose());
  if (mode === "managed") {
    const bucket = await mf.getR2Bucket("WORKFLOW_CODE", managedName);
    await bucket.put(workflowCodeKey({ environment: id, revision: original.revision }), first, {
      sha256: original.revision,
    });
    await bucket.put(workflowCodeKey({ environment: id, revision: updated.revision }), second, {
      sha256: updated.revision,
    });
  }
  const api = await connect(mf);
  await api.initialize();
  async function restart() {
    await mf.setOptions(options);
    return connect(mf);
  }
  async function waitForQuote(runId: string, worker = "first") {
    const workflow = await mf.unsafeIntrospectWorkflowInstance(
      mode === "managed" ? managedName : worker,
      mode === "managed" ? "DynamicWorkflow" : "SiteWorkflow",
      workflowInstanceId({ environment: id, id: runId }),
    );
    return workflow.waitForStepResult({ name: "Read agreed quote" });
  }
  return { mf, api, restart, waitForQuote };
}

it.each(["standalone", "managed"] as const)(
  "replays a recorded quote under the original %s code and release after a switch",
  async (mode) => {
    const { api, restart, waitForQuote } = await startSite(mode);
    const [{ id: runId, issue }, retry] = await Promise.all([
      api.start("bay-9"),
      api.start("bay-9"),
    ]);
    expect(issue).toBeNull();
    expect(retry).toMatchObject({ id: runId, issue: null });
    expect(await waitForQuote(runId)).toBe(1500);
    await api.upgrade();
    await api.decide("bay-9", "approved");
    const current = await restart();
    expect(await current.start("bay-9")).toMatchObject({ ...original, id: runId });
    expect(await current.payment("bay-9")).toBeNull();
    await current.signal(runId);
    await expect.poll(async () => (await current.inspect(runId))?.status).toBe("complete");
    expect(await current.inspect(runId)).toMatchObject({ status: "complete", output: true });
    expect(await current.payment("bay-9")).toEqual({ cents: 1500, hours: 48, release: "spring" });

    const next = await current.start("bay-10");
    expect(await waitForQuote(next.id, "second")).toBe(1500);
    await current.decide("bay-10", "approved");
    await current.signal(next.id);
    await expect.poll(async () => (await current.inspect(next.id))?.status).toBe("complete");
    expect(await current.payment("bay-10")).toEqual({ cents: 1500, hours: 24, release: "summer" });

    expect(await current.atCloudflare(next)).toBe("complete");
    expect(await current.remove(next.id)).toBe(true);
    expect(await current.inspect(next.id)).toBeNull();
    expect(await current.atCloudflare(next)).toContain("instance.not_found");
  },
);

it.each(["standalone", "managed"] as const)(
  "acts on an approval when the %s Runtime fails once as the booking wakes",
  async (mode) => {
    const { api, restart, waitForQuote } = await startSite(mode);
    const { id: runId } = await api.start("bay-9");
    expect(await waitForQuote(runId)).toBe(1500);
    await api.decide("bay-9", "approved");
    const current = await restart();
    await current.failNextRead();
    await current.signal(runId);
    await expect
      .poll(async () => (await current.inspect(runId))?.status)
      .toMatch(/complete|errored/u);
    expect(await current.payment("bay-9")).toMatchObject({ hours: 48 });
  },
);

it.each(["cancelled", "revoked"] as const)(
  "refuses a late approval when the booking or the coordinator's permission is %s",
  async (state) => {
    const { api, waitForQuote } = await startSite("managed");
    const run = await api.start("bay-9");
    expect(await waitForQuote(run.id)).toBe(1500);
    await api.decide("bay-9", state);
    await api.signal(run.id);
    await expect.poll(async () => (await api.inspect(run.id))?.status).toBe("complete");
    expect(await api.payment("bay-9")).toBeNull();
  },
);

it("does not replace a withdrawn managed revision with the active release", async () => {
  const { api, mf, restart, waitForQuote } = await startSite("managed");
  const { id: runId } = await api.start("bay-9");
  expect(await waitForQuote(runId)).toBe(1500);
  await api.upgrade();
  const bucket = await mf.getR2Bucket("WORKFLOW_CODE", managedName);
  await bucket.put(workflowCodeKey({ environment: id, revision: original.revision }), second, {
    sha256: updated.revision,
  });
  const current = await restart();
  await current.decide("bay-9", "approved");
  await current.signal(runId);
  await expect.poll(async () => (await current.inspect(runId))?.status).toBe("missing_code");
  expect(await current.payment("bay-9")).toBeNull();
});

it.each(["standalone", "managed"] as const)(
  "does not send an offer after the %s wait expires",
  async (mode) => {
    const { api, mf } = await startSite(mode);
    await using workflow = await mf.unsafeIntrospectWorkflow(
      mode === "managed" ? managedName : "first",
      mode === "managed" ? "DynamicWorkflow" : "SiteWorkflow",
    );
    await workflow.modifyAll(async (m) => m.forceEventTimeout({ name: "Choose a date" }));
    const run = await api.start("bay-9");
    await expect.poll(async () => (await api.inspect(run.id))?.status).toBe("timed_out");
    await api.decide("bay-9", "approved");
    expect(await api.signal(run.id)).toMatchObject({ status: "timed_out" });
    expect(await api.payment("bay-9")).toBeNull();
  },
);

it("restricts a managed preview to its private SDK and rejects other projects and expired routes", async () => {
  const preview = "runtime-preview-walks";
  const target = { project: "walks", environment: "preview", expiresAt: Date.now() + 60_000 };
  const pin = { ...original, revision: createHash("sha256").update(isolation).digest("hex") };
  const service = { type: "worker", worker: managedName } as const;
  const api = worker(preview, runtime, {
    env: {
      DB: { type: "d1", id: preview },
      ID: { type: "text", value: preview },
      ORIGINAL: { type: "json", value: pin },
      UPDATED: { type: "json", value: updated },
      RUNTIME: { type: "worker", worker: preview },
      HOST: { ...service, props: target },
      OTHER: { ...service, props: { ...target, project: "other" } },
      EXPIRED: { ...service, props: { ...target, expiresAt: 1 } },
      LIVE: { ...service, props: { project: "walks", environment: "production" } },
    },
  });
  const mf = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [api, managed(preview, "preview")],
  });
  onTestFinished(() => mf.dispose());
  const bucket = await mf.getR2Bucket("WORKFLOW_CODE", managedName);
  await bucket.put(workflowCodeKey({ environment: preview, revision: pin.revision }), isolation, {
    sha256: pin.revision,
  });
  const env = await mf.getBindings<{
    RUNTIME: Runtime;
    HOST: ManagedWorkflowHost;
    OTHER: ManagedWorkflowHost;
    EXPIRED: ManagedWorkflowHost;
    LIVE: ManagedWorkflowHost;
  }>(preview);
  await env.RUNTIME.initialize();
  const { id: runId } = await env.RUNTIME.start("preview-booking");
  await using instance = await mf.unsafeIntrospectWorkflowInstance(
    managedName,
    "DynamicWorkflow",
    workflowInstanceId({ environment: preview, id: runId }),
  );
  await expect.poll(async () => (await env.RUNTIME.inspect(runId))?.status).toBe("complete");
  expect(await instance.getOutput()).toEqual({
    own: true,
    foreign: false,
    outbound: false,
    bindings: ["RUNTIME"],
  });
  const run = { ...pin, id: runId, environment: preview };
  expect(await env.HOST.status(run)).toMatchObject({ status: "complete" });
  expect(await env.HOST.verify(preview, [pin], preview)).toBe(true);
  expect(await env.HOST.verify(preview, [pin], id)).toBe(false);
  expect(await env.HOST.verify(preview, [updated])).toBe(false);
  await expect(async () => env.OTHER.verify(preview, [pin])).rejects.toThrow(
    "Invalid workflow destination.",
  );
  await expect(async () => env.OTHER.status(run)).rejects.toThrow("Invalid workflow destination.");
  await expect(async () => env.EXPIRED.status(run)).rejects.toThrow(
    "Invalid workflow destination.",
  );
  await expect(async () => env.LIVE.status({ ...run, environment: id })).rejects.toThrow(
    "Invalid workflow destination.",
  );
});

it("stops a warm managed instance if its implementation is withdrawn during a wait", async () => {
  const { api, mf, waitForQuote } = await startSite("managed");
  const { id: runId } = await api.start("bay-9");
  expect(await waitForQuote(runId)).toBe(1500);
  const bucket = await mf.getR2Bucket("WORKFLOW_CODE", managedName);
  await bucket.delete(workflowCodeKey({ environment: id, revision: original.revision }));
  await api.decide("bay-9", "approved");
  await api.signal(runId);
  await expect.poll(async () => (await api.inspect(runId))?.status).toBe("missing_code");
  expect(await api.payment("bay-9")).toBeNull();
});
