import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { releaseId, RuntimeConfig } from "@repo/module-plan";
import { encodeBuild, sealBuild, type ReleaseBuild } from "@repo/release-format";
import { deploy, type upgrade } from "@repo/standalone";
import type { HealthProblem } from "@repo/studio-contract/site";
import { workflowSelectionSchema, type WorkflowRevision } from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";
import { build } from "esbuild";
import {
  type MiniflareOptions,
  type MiniflareWorkerConfig,
  Response as WorkerResponse,
} from "miniflare";

export const target = { accountId: "a".repeat(32), name: "walks" };
const library = {
  modules: [{ id: "media", runtime: "@pakshi/media-runtime", options: {} }],
} as const;
/** Forms with a webhook that needs two settings on the host. */
export const enquiries = {
  modules: [
    {
      id: "forms",
      runtime: "@pakshi/forms-runtime",
      options: {
        definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
        webhook: "dispatch",
      },
    },
  ],
} as const;

export function save(
  layout: string,
  config: ReleaseBuild["config"] = library,
  extraSource: ReleaseBuild["source"] = [],
) {
  const file = (path: string) => ({ path, bytes: Buffer.from(layout) });
  const build = sealBuild({
    config,
    mainModule: "site.js",
    modules: [file("site.js")],
    assets: [file(`assets/${layout}-Xb6x2vDt.js`), file(`assets/${layout}-q4x5evDX.css`)],
    source: [
      ...["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
        file,
      ),
      ...extraSource,
    ],
  });
  writeFileSync(join(".pakshi/builds", build.id), encodeBuild(build));
  return build;
}

/** Stands in for the Runtime where a test never runs a site on it. */
export const runtimeNamed = (
  name: string,
) => `import { WorkerEntrypoint } from "cloudflare:workers";
export const install = () => {};
export class SiteApi extends WorkerEntrypoint {}
export class WorkflowOperations extends WorkerEntrypoint {}
export default { name: ${JSON.stringify(name)}, fetch: (request, env) => new Response(env.RUN_ID) };`;

export function publish(build: ReleaseBuild) {
  return {
    ...target,
    runtimeSource: runtimeNamed("trusted"),
    runtimeMajor: 0,
    mode: "simulated" as const,
    settings: {},
    build,
  };
}

const readConfig = Schema.decodeUnknownSync(Schema.fromJsonString(RuntimeConfig));
const readRevision = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ revision: Schema.String })),
);

type Host = NonNullable<Parameters<typeof deploy>[1]> & NonNullable<Parameters<typeof upgrade>[1]>;
export function cloud(context: TestContext) {
  const directory = mkdtempDisposableSync(join(tmpdir(), "standalone-"));
  const original = process.cwd();
  context.after(() => {
    process.chdir(original);
    directory.remove();
  });
  process.chdir(directory.path);
  mkdirSync(".pakshi/builds", { recursive: true });
  const active = new Map<string, { id: string; versionId: string }>();
  const builds = new Map<string, ReleaseBuild>();
  const sources = new Map<string, string>();
  const workflow = {
    bundles: new Map<string, Uint8Array>(),
    bindings: new Map<string, readonly WorkflowRevision[]>(),
    active: new Array<WorkflowRevision>(),
    required: new Array<WorkflowRevision>(),
    deployment: 0,
  };
  let runId = "";
  let authorization = "";
  const resetToken = randomUUID();
  const problems: HealthProblem[] = [];
  const host: Host = {
    async cloudflareToken() {
      return "token";
    },
    async getSubdomain() {
      return "test";
    },
    async provisionDatabase() {
      return { databaseId: "db-1", databaseName: "walks-db" };
    },
    async provisionBuckets({ name }) {
      return { filesBucketName: name + "-files" };
    },
    async provisionQueues() {
      return { queueName: "walks-jobs" };
    },
    async attachQueues() {
      return { queueName: "walks-jobs" };
    },
    async installedStorage() {
      return { databaseId: "db-1", filesBucketName: "walks-files" };
    },
    async verifyRuntimeStorage(_auth, runtime) {
      if (!("versionId" in runtime) || runtime.runId !== runId || runtime.databaseId !== "db-1")
        throw new Error("Wrong Runtime storage");
      return runtime.versionId;
    },
    async cloudflare() {
      return { uuid: "db-1", name: "walks-db" };
    },
    async activeDeployment(_auth, name) {
      return active.get(name) ?? null;
    },
    async stageSiteTarget() {
      return randomUUID();
    },
    async stageRuntime(_auth, runtime) {
      if (!active.has(runtime.project))
        throw new Error("The Site Worker has no deployment for the binding.");
      runId = runtime.runId;
      authorization = "Bearer " + runtime.staffToken;
      const versionId = randomUUID();
      sources.set(versionId, runtime.source);
      return versionId;
    },
    async readRuntimeSource(_auth, name, versionId) {
      const source = sources.get(versionId);
      if (!source || active.get(name)?.versionId !== versionId)
        throw new Error("Missing Runtime source");
      return source;
    },
    async installWorkflow(_auth, { runtime, revision, bytes }) {
      if (runtime !== "walks-runtime") throw new Error("Wrong workflow destination");
      if (bytes) workflow.bundles.set(revision, bytes);
      if (!workflow.bundles.has(revision)) throw new Error("Missing retained code");
    },
    async stageRuntimeUpgrade(_auth, { name, versionId, source, workflows }) {
      if (name !== "walks-runtime" || active.get(name)?.versionId !== versionId)
        throw new Error("The installed Runtime has changed");
      const staged = randomUUID();
      sources.set(staged, source);
      const revisions = workflows ?? workflow.bindings.get(versionId);
      if (revisions) workflow.bindings.set(staged, revisions);
      return staged;
    },
    async activateWorker(_auth, { name, versionId }) {
      active.set(name, { id: randomUUID(), versionId });
    },
    async configureWorker() {},
    async stageSite(_auth, { build }) {
      const versionId = randomUUID();
      builds.set(versionId, build);
      return versionId;
    },
    async fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === "walks-runtime.test.workers.dev") {
        if (request.headers.get("authorization") !== authorization)
          return new Response(null, { status: 401 });
        if (url.pathname === "/initialize" && request.method === "POST") {
          const version = active.get("walks-runtime")?.versionId;
          return new Response(
            request.headers.has("X-Pakshi-Version") ? runId + ":" + version : runId,
          );
        }
        if (url.pathname === "/schema/prepare")
          return new Response((await releaseId(readConfig(await request.text()))).id);
        if (url.pathname.startsWith("/schema/"))
          return new Response(readRevision(await request.text()).revision);
        if (url.pathname.startsWith("/workflow-catalogue")) {
          const live = active.get("walks-runtime");
          assert.ok(live);
          const version = request.headers.get("X-Pakshi-Version");
          const bindings = workflow.bindings.get(live.versionId);
          if (!bindings) return new Response(null, { status: 204 });
          assert.equal(version, live.versionId);
          if (request.method === "GET")
            return Response.json({
              environment: "walks-runtime",
              bindings,
              active: workflow.active,
              deployment: workflow.deployment,
              required: workflow.required,
            });
          const selection = workflowSelectionSchema.parse(await request.json());
          if (url.pathname === "/workflow-catalogue/activate") {
            workflow.active = selection.active;
            workflow.deployment = selection.deployment;
          }
          return new Response(String(selection.deployment));
        }
        if (url.pathname === "/password-resets" && request.method === "POST") {
          assert.deepEqual(await request.json(), { email: "ada@example.com" });
          return Response.json({ token: resetToken });
        }
        if (url.pathname === "/api/jobs/health" && request.method === "POST") {
          assert.equal(await request.json(), null);
          return Response.json(problems);
        }
        if (url.pathname === "/modules") return Response.json({ modules: [], permissions: [] });
      }
      if (url.hostname === "walks.test.workers.dev" && !request.headers.has("authorization")) {
        if (url.pathname === "/") return new Response("Welcome");
        const live = active.get(target.name);
        if (url.pathname === "/api/ready" && live)
          return new Response(builds.get(live.versionId)?.id + ":" + runId);
        const asset =
          live &&
          builds.get(live.versionId)?.assets.find((file) => "/" + file.path === url.pathname);
        if (asset) return new Response(new Uint8Array(asset.bytes));
      }
      return new Response(null, { status: 404 });
    },
  };
  return { host, active, builds, sources, resetToken, workflow, problems };
}

export async function runtimeSource() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
    bundle: true,
    platform: "neutral",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker"],
    format: "esm",
    external: ["cloudflare:*", "node:*"],
    write: false,
  });
  const [bundle] = outputFiles;
  assert.ok(bundle);
  return bundle.text;
}

export function local(
  runtime: MiniflareWorkerConfig,
  site: string,
  contents = `export default { fetch(request, env) { return env.PAKSHI.request("auth", request) } }`,
  bindings: MiniflareWorkerConfig["env"] = {},
): MiniflareOptions {
  return {
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    resourcePersistencePath: process.cwd(),
    workers: [
      {
        config: runtime,
        dev: {
          outboundService: { type: "fetcher", handler: () => new WorkerResponse("available") },
        },
      },
      {
        config: {
          name: "site",
          triggers: [{ type: "fetch", pattern: site + "/*" }],
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "site.mjs",
            modulesRoot: process.cwd(),
            modules: {
              "site.mjs": {
                type: "esm",
                contents,
              },
            },
          },
          env: {
            ...bindings,
            PAKSHI: { type: "worker", worker: runtime.name, exportName: "SiteApi" },
          },
        },
      },
    ],
  };
}
