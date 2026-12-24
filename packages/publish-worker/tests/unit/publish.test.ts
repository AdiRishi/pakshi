import { DatabaseSync } from "node:sqlite";

import {
  activeDeployment,
  checkProviders,
  cloudflare,
  registerWorkflow,
  publishRuntime,
  stageSite,
  syncOrigin,
  verifySiteBinding,
  verifyRuntimeStorage,
} from "@repo/publish-worker";
import { sealBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";
import { afterEach, expect, test, vi } from "vitest";

const auth = { accountId: "a".repeat(32), token: "management-token" };
const owner = "site-42";
const gateway = {
  name: "walks-2",
  namespace: "preview-sites",
  service: "preview-gateway",
  props: { project: "walks", environment: "preview", runtime: "walks-preview" },
};
const service = { name: "PAKSHI", type: "service", service: gateway.service, props: gateway.props };

const forms = {
  id: "forms",
  runtime: "@pakshi/forms-runtime",
  options: { definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } } },
} as const;
const email = { id: "email", runtime: "@pakshi/email-runtime", options: {} } as const;

function build(chunk: string) {
  const source = (path: string) => ({ path, bytes: Buffer.from("private") });
  return sealBuild({
    config: { modules: [forms] },
    mainModule: "server.mjs",
    modules: [{ path: "server.mjs", bytes: Buffer.from("export default {}") }],
    assets: [{ path: `assets/walk-${chunk}.js`, bytes: Buffer.from(chunk) }],
    source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
      source,
    ),
  });
}

const readMetadata = Schema.decodeUnknownSync(Schema.String);

function api(
  handle: (
    request: Request,
    path: string,
    body: FormData | undefined,
  ) => Response | Promise<Response>,
) {
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.replace(
      `/client/v4/accounts/${auth.accountId}/workers`,
      "",
    );
    return Promise.resolve(
      handle(request, path, init?.body instanceof FormData ? init.body : undefined),
    );
  };
  vi.stubGlobal("fetch", fetcher);
}

function success(result: Schema.Json, status = 200) {
  return Response.json({ success: true, errors: [], result }, { status });
}

afterEach(() => vi.unstubAllGlobals());

test("a site that sells can only be published as a simulation, whatever keys it has", () => {
  const selling = {
    settings: { PAKSHI_STRIPE_SECRET_KEY: "sk_test_walks" },
    config: {
      modules: [
        { id: "payments", runtime: "@pakshi/payments-runtime", options: { providers: ["stripe"] } },
        { id: "stripe", runtime: "@pakshi/stripe-runtime", options: {} },
      ],
    },
  };
  expect(() => checkProviders({ ...selling, mode: "production" })).toThrow(
    "Pakshi cannot take real payments yet.",
  );
  expect(checkProviders({ ...selling, mode: "simulated" }).settings).toEqual({});
});

test("a release uploads the previous release's hashed assets with its own", async () => {
  const read = Schema.decodeUnknownSync(
    Schema.Struct({
      manifest: Schema.Record(
        Schema.String,
        Schema.Struct({ hash: Schema.String, size: Schema.Finite }),
      ),
    }),
  );
  let paths: string[] = [];
  const scripts: string[] = [];
  api(async (request, path, body) => {
    const target = "/dispatch/namespaces/preview-sites/scripts/walks-2";
    if (path === target + "/assets-upload-session") {
      const { manifest } = read(await request.json());
      paths = Object.keys(manifest);
      return success({
        jwt: "session",
        buckets: Object.values(manifest).map((file) => [file.hash]),
      });
    }
    if (path === "/assets/upload" && request.headers.get("authorization") === "Bearer session") {
      for (const part of body?.values() ?? []) {
        if (part instanceof File) scripts.push(Buffer.from(await part.text(), "base64").toString());
      }
      return scripts.length === 2 ? success({ jwt: "complete" }, 201) : success({}, 202);
    }
    if (request.method === "PUT" && path === target) return success({});
    return new Response(null, { status: 403 });
  });
  const previous = build("BOypkAGK");
  await stageSite(auth, {
    ...gateway,
    settings: {},
    build: build("DWWq-3Ak"),
    previous: sealBuild({
      ...previous,
      assets: [
        ...previous.assets,
        { path: "assets/withdrawn.html", bytes: Buffer.from("removed") },
      ],
    }),
  });
  expect(paths.sort()).toEqual(["/assets/walk-BOypkAGK.js", "/assets/walk-DWWq-3Ak.js"]);
  expect(scripts.sort()).toEqual(["BOypkAGK", "DWWq-3Ak"]);
});

test("a managed site uses the publisher's gateway identity and the cached asset completion token", async () => {
  let metadata = "";
  api((request, path, body) => {
    const target = "/dispatch/namespaces/preview-sites/scripts/walks-2";
    if (path === target + "/assets-upload-session") return success({ buckets: [], jwt: "cached" });
    if (path === target && request.method === "PUT") {
      metadata = readMetadata(body?.get("metadata"));
      return success({});
    }
    return new Response(null, { status: 403 });
  });
  await stageSite(auth, {
    ...gateway,
    settings: { PAKSHI_SITE_SMS_KEY: "key-for-tests" },
    build: build("BOypkAGK"),
  });
  expect(JSON.parse(metadata)).toMatchObject({
    assets: { jwt: "cached" },
    bindings: [
      service,
      { name: "PAKSHI_SITE_SMS_KEY", type: "secret_text", text: "key-for-tests" },
    ],
  });
});

test("a production Runtime gets its storage, limiter and mail bindings", async () => {
  let metadata = "";
  api((_request, path, body) => {
    if (path !== "/dispatch/namespaces/live-runtimes/scripts/walks")
      return new Response(null, { status: 403 });
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await publishRuntime(auth, {
    name: "walks",
    namespace: "live-runtimes",
    preview: true,
    databaseId: "database",
    queueName: "walks-jobs",
    source: "export default {}",
    runId: "test",
    staffToken: "staff-secret",
    moduleSecret: "a".repeat(64),
    mode: "production",
    siteOrigin: "https://walks.example.org",
    publicUrl: "https://studio.example.org/",
    settings: {},
    config: {},
    filesBucketName: "walks-files",
  });
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "STAFF_TOKEN", type: "secret_text", text: "staff-secret" },
      { name: "DB", type: "d1", id: "database" },
      { name: "SITE_ORIGIN", type: "plain_text", text: "https://walks.example.org" },
      { name: "PUBLIC_URL", type: "plain_text", text: "https://studio.example.org/" },
      { name: "PREVIEW", type: "json", json: true },
      { name: "FILES", type: "r2_bucket", bucket_name: "walks-files" },
      { name: "IMAGES", type: "images" },
      {
        name: "LIMITER",
        type: "ratelimit",
        namespace_id: expect.stringMatching(/^[1-9]\d*$/u),
        simple: { limit: 20, period: 60 },
      },
      { name: "EMAIL", type: "send_email" },
    ]),
  });
});

const settings = {
  PAKSHI_EMAIL_FROM: "bot@example.org",
  PAKSHI_FORMS_CRM_URL: "https://hooks.pakshi.dev/enquiries?key=private",
  PAKSHI_FORMS_CRM_SECRET: "whsec_private",
};
const formsRuntime = {
  name: "walks",
  namespace: "live-runtimes",
  preview: false,
  databaseId: "database",
  queueName: "walks-jobs",
  source: "export default {}",
  runId: "test",
  staffToken: "staff-secret",
  moduleSecret: "a".repeat(64),
  mode: "production",
  siteOrigin: "https://walks.example.org",
  publicUrl: "https://studio.example.org/",
  filesBucketName: "walks-files",
  settings: { ...settings, PAKSHI_CLOUD_TOKEN: "operator", PATH: "/usr/bin" },
  config: { modules: [email, forms] },
} as const;

test("a Runtime receives only the operator's settings for its own modules, as secrets", async () => {
  let metadata = "";
  api((_request, _path, body) => {
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await publishRuntime(auth, formsRuntime);
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining(
      Object.entries(settings).map(([name, text]) => ({ name, type: "secret_text", text })),
    ),
  });
  expect(metadata).not.toContain("operator");
  expect(metadata).not.toContain("/usr/bin");
  await publishRuntime(auth, { ...formsRuntime, config: { modules: [email] } });
  expect(metadata).toContain(settings.PAKSHI_EMAIL_FROM);
  expect(metadata).not.toContain("PAKSHI_FORMS_");
  await publishRuntime(auth, { ...formsRuntime, mode: "simulated" });
  expect(metadata).not.toContain("PAKSHI_");
  expect(metadata).not.toContain("send_email");
});

test("every Runtime gets a secret for its modules that differs from its staff token", async () => {
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    preview: false,
    databaseId: "database",
    queueName: "walks-jobs",
    source: "export default {}",
    runId: "test",
    staffToken: "s".repeat(64),
    moduleSecret: "a".repeat(64),
    config: { modules: [email] },
    filesBucketName: "walks-files",
    settings: {},
    siteOrigin: "https://walks.example.org",
    publicUrl: "https://studio.example.org/",
    mode: "simulated",
  } as const;
  let metadata = "";
  api((_request, _path, body) => {
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await publishRuntime(auth, runtime);
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "MODULE_SECRET", type: "secret_text", text: runtime.moduleSecret },
    ]),
  });
  for (const moduleSecret of [runtime.staffToken, "short"])
    await expect(publishRuntime(auth, { ...runtime, moduleSecret })).rejects.toThrow(
      "separate secret for its modules",
    );
});

test("a delayed activation cannot bring back a detached domain or change another one", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE runtime_addresses (origin TEXT PRIMARY KEY, main INTEGER NOT NULL) STRICT");
  const query = Schema.decodeUnknownSync(
    Schema.Struct({ sql: Schema.String, params: Schema.Array(Schema.String) }),
  );
  let hold = "";
  const held = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  api(async (request) => {
    if (
      request.headers.get("Authorization") !== "Bearer management-token" ||
      new URL(request.url).pathname !==
        `/client/v4/accounts/${auth.accountId}/d1/database/walks/query`
    )
      return new Response(null, { status: 403 });
    const { sql, params } = query(await request.json());
    if (hold && sql.startsWith(hold)) {
      hold = "";
      held.resolve();
      await resume.promise;
    }
    const results = db.prepare(sql).all(...params);
    return success([
      { success: true, results: results.map(({ origin }) => ({ origin: String(origin) })) },
    ]);
  });
  const change = (hostname: string, active: boolean) =>
    syncOrigin(auth, { databaseId: "walks", hostname, active });
  const served = () =>
    db.prepare("SELECT origin FROM runtime_addresses WHERE origin LIKE 'https://%'").all();
  await change("club.example.org", true);
  const club = { origin: "https://club.example.org" };
  hold = "UPDATE";
  const late = change("old.example.org", true);
  await held.promise;
  await change("old.example.org", false);
  resume.resolve();
  await expect(late).rejects.toThrow(/detached/u);
  expect(served()).toEqual([club]);
  await change("maps.example.org", true);
  await change("maps.example.org", true);
  expect(served()).toEqual([club, { origin: "https://maps.example.org" }]);
  await change("maps.example.org", false);
  expect(db.prepare("SELECT origin, main FROM runtime_addresses").all()).toEqual([
    { ...club, main: 0 },
  ]);
  api(() => success([{ success: false }]));
  await expect(change("maps.example.org", true)).rejects.toThrow(/D1/u);
});

test("a missing or mismatched gateway identity blocks activation", async () => {
  for (const props of [null, { ...gateway.props, runtime: "elsewhere" }]) {
    api(() => success([{ ...service, props }]));
    await expect(verifySiteBinding(auth, gateway)).rejects.toThrow(/Runtime connection/);
  }
  api(() => success([{ type: "assets", name: "ASSETS" }, service]));
  await verifySiteBinding(auth, gateway);
});

test("an existing Worker under another owner's name cannot be adopted", async () => {
  api(() => success({ tags: ["other-owner"] }));
  await expect(activeDeployment(auth, "walks", owner)).rejects.toThrow(/does not belong/);
});

test("Cloudflare errors preserve status and codes without repeating provider output", async () => {
  api(() =>
    Response.json(
      { success: false, errors: [{ code: 10021, message: auth.token }] },
      { status: 400 },
    ),
  );
  await expect(cloudflare(auth, "/workers/scripts/walks")).rejects.toMatchObject({
    status: 400,
    codes: [10021],
    message: expect.not.stringContaining(auth.token),
  });
});

test("recovery reads the active deployment, even when the same version was deployed twice", async () => {
  const versions = [{ version_id: "site-version", percentage: 100 }];
  api((_request, path) =>
    path === "/workers/walks"
      ? success({ tags: [owner] })
      : success({
          deployments: [
            { id: "rollback", versions },
            { id: "initial", versions },
          ],
        }),
  );
  await expect(activeDeployment(auth, "walks", owner)).resolves.toEqual({
    id: "rollback",
    versionId: "site-version",
  });
});

test("an operator cannot back up another project's storage after a Runtime binding changes", async () => {
  const config = { modules: [forms] } as const;
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    runId: "walks-installation",
    config,
    databaseId: "walks-d1",
    filesBucketName: "walks-files",
  };
  const database = { name: "DB", type: "d1", id: "walks-d1" };
  const files = { name: "FILES", type: "r2_bucket", bucket_name: "walks-files" };
  api((_request, path) =>
    path.endsWith("/settings")
      ? success({
          bindings: [
            database,
            files,
            { name: "RUN_ID", type: "plain_text", text: "walks-installation" },
            { name: "CONFIG", type: "json", json: config },
          ],
        })
      : success({ script: { deployment_id: "live" } }),
  );
  expect(await verifyRuntimeStorage(auth, runtime)).toBe("live");
  files.bucket_name = "repairs-files";
  await expect(verifyRuntimeStorage(auth, runtime)).rejects.toThrow(/no longer matches/);
  files.bucket_name = "walks-files";
  database.id = "repairs-d1";
  await expect(verifyRuntimeStorage(auth, runtime)).rejects.toThrow(/no longer matches/);
});

test("registration refuses to take over a workflow owned by a different Worker", async () => {
  api(() => success({ name: "walks", script_name: "tickets", class_name: "SiteWorkflow" }));
  await expect(registerWorkflow(auth, "walks")).rejects.toThrow(/expected Worker/u);
});
