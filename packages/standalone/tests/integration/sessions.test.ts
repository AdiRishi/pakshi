import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { stageRuntimeUpgrade } from "@repo/publish-worker";
import { simulatedWorker } from "@repo/runtime-assembly";
import { deploy, upgrade } from "@repo/standalone";
import * as Schema from "effect/Schema";
import { build } from "esbuild";
import {
  Miniflare,
  type MiniflareOptions,
  type MiniflareWorkerConfig,
  type Response as WorkerResponse,
} from "miniflare";

import { cloud, publish, save } from "./host.ts";

const readVersion = Schema.decodeUnknownSync(
  Schema.Struct({
    bindings: Schema.Array(
      Schema.Union([
        Schema.Struct({
          type: Schema.Literal("inherit"),
          name: Schema.String,
          version_id: Schema.String,
        }),
        Schema.Struct({ type: Schema.Literal("version_metadata"), name: Schema.String }),
      ]),
    ),
    modules: Schema.Tuple([Schema.Struct({ content_base64: Schema.String })]),
  }),
);

function local(runtime: MiniflareWorkerConfig, site: string): MiniflareOptions {
  return {
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    resourcePersistencePath: process.cwd(),
    workers: [
      { config: runtime },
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
                contents:
                  "export default { fetch(request, env) { return env.PAKSHI.authHandle(request) } }",
              },
            },
          },
          env: {
            PAKSHI: { type: "worker", worker: runtime.name, exportName: "SiteApi" },
          },
        },
      },
    ],
  };
}

function post(origin: string, body: Schema.Json) {
  return {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function cookies(response: WorkerResponse) {
  assert.equal(response.status, 200);
  const values = response.headers.getSetCookie().map((value) => value.split(";")[0]);
  assert.ok(values.length);
  return values.join("; ");
}

await test("Studio and visitor cookies survive activation of an upgraded Runtime on the same D1 database", async (context) => {
  const { host } = cloud(context);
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
  const options = {
    ...publish(save("members", { auth: { id: "auth" } })),
    runtimeSource: bundle.text,
  };
  const release = await deploy(options, host);
  const staff = new URL(release.staff).origin;
  const site = new URL(release.site).origin;
  const authorization = readFileSync(release.headerFile, "utf8").slice("Authorization: ".length);
  const initial = simulatedWorker(bundle.text, options.build.config, {
    runId: release.runId,
    token: authorization.slice("Bearer ".length),
    siteOrigin: site,
    siteAuthSecret: readFileSync(release.stateDirectory + "/site-auth.secret", "utf8"),
    staffSecret: randomUUID(),
  });
  assert.ok(initial.env);
  const env = initial.env;
  env.STAFF_ORIGIN = { type: "text", value: staff };
  env.STAFF_PROJECT = { type: "text", value: release.name };
  env.DB = { type: "d1", id: release.databaseId };
  const runtime = new Miniflare(local(initial, site));
  await using resources = new AsyncDisposableStack();
  resources.defer(() => runtime.dispose());

  const operator = { headers: { authorization } };
  const initialized = await runtime.dispatchFetch(staff + "/initialize", {
    ...operator,
    method: "POST",
  });
  assert.equal(await initialized.text(), release.runId);
  const invitation = await runtime.dispatchFetch(staff + "/bootstrap", {
    ...operator,
    method: "POST",
    body: JSON.stringify({ email: "owner@example.com" }),
  });
  const { token } = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
    await invitation.json(),
  );
  const owner = await runtime.dispatchFetch(
    staff + "/invitations/accept",
    post(staff, { token, name: "Ada", password: "the mountain trail" }),
  );
  const staffCookie = cookies(owner);
  const staffIdentity = await owner.json();

  const email = "visitor@example.com";
  const requested = await runtime.dispatchFetch(
    site + "/__pakshi/auth/request-code",
    post(site, { email, locale: "en" }),
  );
  assert.deepEqual(await requested.json(), { ok: true });
  const inbox = await runtime.dispatchFetch(staff + "/test-auth-inbox", operator);
  const {
    messages: [{ code }],
  } = Schema.decodeUnknownSync(
    Schema.Struct({ messages: Schema.Tuple([Schema.Struct({ code: Schema.String })]) }),
  )(await inbox.json());
  const visitor = await runtime.dispatchFetch(
    site + "/__pakshi/auth/verify-code",
    post(site, { email, code }),
  );
  const visitorCookie = cookies(visitor);
  const visitorIdentity = await visitor.json();

  const next = randomUUID();
  const versions = "/workers/workers/walks-runtime/versions";
  let staged: MiniflareWorkerConfig | undefined;
  context.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path.endsWith(versions + "/" + release.runtimeVersion)) {
        const secrets = ["STAFF_SECRET", "STAFF_TOKEN", "SITE_AUTH_SECRET"];
        const bindings = Object.entries(env).map(([name, binding]) => ({
          name,
          type: secrets.includes(name)
            ? "secret_text"
            : binding.type === "text"
              ? "plain_text"
              : binding.type,
        }));
        return Response.json({ success: true, result: { id: release.runtimeVersion, bindings } });
      }
      if (path.endsWith(versions) && request.method === "POST") {
        const { bindings, modules } = readVersion(await request.json());
        const inherited: NonNullable<MiniflareWorkerConfig["env"]> = {};
        for (const entry of bindings) {
          const { name } = entry;
          if (entry.type === "version_metadata") {
            inherited[name] = { type: "json", value: { id: next } };
            continue;
          }
          const binding = env[name];
          assert.equal(entry.version_id, release.runtimeVersion);
          assert.ok(binding);
          inherited[name] = binding;
        }
        staged = {
          ...initial,
          env: inherited,
          manifest: {
            mainModule: "worker.mjs",
            modulesRoot: process.cwd(),
            modules: {
              "worker.mjs": {
                type: "esm",
                contents: Buffer.from(modules[0].content_base64, "base64").toString(),
              },
            },
          },
        };
        return Response.json({ success: true, result: { id: next } });
      }
      return new Response(null, { status: 403 });
    },
  );
  host.stageRuntimeUpgrade = stageRuntimeUpgrade;
  const activate = host.activateWorker;
  host.activateWorker = async (auth, worker) => {
    assert.equal(worker.versionId, next);
    assert.ok(staged);
    await runtime.setOptions(local(staged, site));
    await activate(auth, worker);
  };
  const fetch = host.fetch;
  host.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== staff) return fetch(input, init);
    const response = await runtime.dispatchFetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
    });
    return new Response(await response.text(), { status: response.status });
  };
  const result = await upgrade(options, host);
  assert.equal(result.runtimeVersion, next);
  const staffSession = await runtime.dispatchFetch(staff + "/session", {
    headers: { cookie: staffCookie },
  });
  assert.equal(staffSession.status, 200);
  assert.deepEqual(await staffSession.json(), staffIdentity);
  const visitorSession = await runtime.dispatchFetch(site + "/__pakshi/auth/session", {
    headers: { cookie: visitorCookie },
  });
  assert.equal(visitorSession.status, 200);
  assert.deepEqual(await visitorSession.json(), visitorIdentity);
});
