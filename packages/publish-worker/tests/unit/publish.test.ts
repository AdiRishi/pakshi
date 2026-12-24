import { DatabaseSync } from "node:sqlite";

import {
  activeDeployment,
  cloudflare,
  installWorkflow,
  registerWorkflow,
  publishRuntime,
  readRuntimeSource,
  stageRuntime,
  stageRuntimeUpgrade,
  stageSite,
  stageSiteTarget,
  syncAuthOrigin,
  verifySiteBinding,
  verifyRuntimeStorage,
} from "@repo/publish-worker";
import { sealBuild, workflowBundle } from "@repo/release-format";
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
  definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
} as const;

const withFiles = {
  ...forms,
  definitions: {
    ...forms.definitions,
    registration: { controls: ["text", "file"], required: {}, initialQuestions: [] },
  },
} as const;

function build(chunk: string) {
  const source = (path: string) => ({ path, bytes: Buffer.from("private") });
  return sealBuild({
    config: { forms },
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

const standaloneRuntime = {
  name: "walks-runtime",
  owner,
  project: "walks",
  databaseId: "database",
  queueName: "walks-jobs",
  source: "export default {}",
  runId: "test",
  staffToken: "staff-secret",
  siteAuthSecret: "a".repeat(64),
  mode: "simulated",
  siteOrigin: "https://walks.example.org",
  staffOrigin: "https://studio.example.org",
  config: { auth: { id: "auth" } },
} as const;

test("a standalone Runtime that sells opens checkout on the staff address", async () => {
  const runtime = {
    ...standaloneRuntime,
    config: {
      payments: {
        id: "payments",
        presentation: "hosted",
        returnPath: "/orders",
        tax: { mode: "inclusive", rates: { zero: 0 } },
        offers: {
          map: {
            title: "Map",
            amount: 500,
            currency: "GBP",
            taxClass: "zero",
            fulfilment: { kind: "order", collection: "Ferry" },
          },
        },
      },
      orders: { id: "orders", path: "/orders" },
    },
  } as const;
  let metadata = "";
  api((_request, path, body) => {
    if (path === "/workers/walks-runtime" || path === "/workers/walks")
      return success({ tags: [owner] });
    if (path !== "/scripts/walks-runtime/versions") return new Response(null, { status: 403 });
    metadata = readMetadata(body?.get("metadata"));
    return success({ id: "staged" });
  });
  await stageRuntime(auth, runtime);
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "PAYMENT_URL", type: "plain_text", text: "https://studio.example.org/" },
    ]),
  });
});

test("private records reuse the reserved Site Worker after a lost response and refuse another owner", async () => {
  const runtime = {
    ...standaloneRuntime,
    config: {
      ...standaloneRuntime.config,
      data: {
        id: "data",
        collections: {
          bookings: {
            label: "Bookings",
            fields: { places: "integer", requestedDates: "dates" },
            managed: { confirmedDate: "date" },
          },
        },
      },
    },
  } as const;
  let site: Schema.Json | undefined;
  let metadata = "";
  api(async (request, path, body) => {
    if (path === "/workers/walks")
      return site ? success(site) : Response.json({ success: false, errors: [] }, { status: 404 });
    if (path === "/workers" && request.method === "POST" && !site) {
      site = Schema.decodeUnknownSync(Schema.Json)(await request.json());
      throw new Error("Lost create response");
    }
    if (path === "/scripts/walks/versions" && site) return success({ id: "private-target" });
    if (path === "/workers/walks-runtime") return success({ tags: [owner] });
    if (path === "/scripts/walks-runtime/versions" && site) {
      metadata = readMetadata(body?.get("metadata"));
      return success({ id: "staged" });
    }
    return new Response(null, { status: 403 });
  });
  await expect(stageSiteTarget(auth, runtime.project, owner)).rejects.toMatchObject({ status: 0 });
  expect(site).toMatchObject({
    name: "walks",
    tags: [owner],
    subdomain: { enabled: false, previews_enabled: false },
  });
  await expect(stageSiteTarget(auth, runtime.project, "other")).rejects.toThrow(
    /Worker walks does not belong/,
  );
  await expect(stageSiteTarget(auth, runtime.project, owner)).resolves.toBe("private-target");
  await expect(stageRuntime(auth, runtime)).resolves.toBe("staged");
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([{ name: "SITE", type: "service", service: "walks" }]),
  });
});

test("a standalone Runtime can call jobs added after installation without private records", async () => {
  let metadata = "";
  api((_request, path, body) => {
    if (path === "/workers/walks-runtime" || path === "/workers/walks")
      return success({ tags: [owner] });
    if (path !== "/scripts/walks-runtime/versions") return new Response(null, { status: 403 });
    metadata = readMetadata(body?.get("metadata"));
    return success({ id: "staged" });
  });
  await stageRuntime(auth, standaloneRuntime);
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([{ name: "SITE", type: "service", service: "walks" }]),
  });
});

const installed = "36ff6c30-6734-4594-953f-a46a74515890";
const upgraded = "160ae71a-ae77-4953-bc2e-f9366b32ee77";
const versions = "/workers/walks-runtime/versions";

test("new and upgraded standalone Content installations can load isolated transforms", async () => {
  const content = {
    id: "content",
    defaultLocale: "en",
    locales: ["en"],
    collections: { walks: { publishing: true, fields: { title: { type: "text" } } } },
  } as const;
  const loader = { name: "BACKFILL_LOADER", type: "worker_loader" };
  let metadata = "";
  let upload: unknown;
  api(async (request, path, body) => {
    if (path === "/workers/walks-runtime" || path === "/workers/walks")
      return success({ tags: [owner] });
    if (path === "/scripts/walks-runtime/versions") {
      metadata = readMetadata(body?.get("metadata"));
      return success({ id: "staged" });
    }
    if (path === versions + "/" + installed)
      return success({ id: installed, bindings: [{ name: "STAFF_SECRET", type: "secret_text" }] });
    if (path === versions && request.method === "POST") {
      upload = await request.json();
      return success({ id: upgraded });
    }
    return new Response(null, { status: 403 });
  });
  await stageRuntime(auth, { ...standaloneRuntime, config: { content } });
  expect(JSON.parse(metadata)).toMatchObject({ bindings: expect.arrayContaining([loader]) });
  await stageRuntimeUpgrade(auth, {
    name: "walks-runtime",
    versionId: installed,
    source: "export default {}",
    project: "walks",
    forms: false,
    hasContent: true,
  });
  expect(upload).toMatchObject({ bindings: expect.arrayContaining([loader]) });
});

test("an upgrade inherits the deployed Runtime bindings even after another version was uploaded", async () => {
  const bindings = [
    { name: "STAFF_SECRET", type: "secret_text" },
    { name: "STAFF_TOKEN", type: "secret_text" },
    { name: "SITE_AUTH_SECRET", type: "secret_text" },
    { name: "FORM_REPLAY_SECRET", type: "secret_text" },
    { name: "WEBHOOK_SECRET", type: "secret_text" },
    { name: "DB", type: "d1", id: "walks" },
    { name: "MEDIA", type: "r2_bucket", bucket_name: "private-photos" },
    { name: "RUN_ID", type: "plain_text", text: "unchanged" },
    { name: "MODE", type: "plain_text", text: "production" },
    { name: "CONFIG", type: "json", json: { forms } },
    { name: "SITE", type: "service", service: "walks" },
  ];
  let upload: Schema.Json | undefined;
  let deploy: string | null = null;
  api(async (request, path) => {
    if (path === versions + "/" + installed && request.method === "GET")
      return success({ id: installed, bindings });
    if (path === versions && request.method === "POST") {
      deploy = new URL(request.url).searchParams.get("deploy");
      upload = Schema.decodeUnknownSync(Schema.Json)(await request.json());
      return success({ id: upgraded });
    }
    return new Response(null, { status: 403 });
  });
  const result = await stageRuntimeUpgrade(auth, {
    name: "walks-runtime",
    project: "walks",
    versionId: installed,
    source: "export default {}",
    forms: true,
    hasContent: false,
  });
  expect(result).toBe(upgraded);
  expect(deploy).toBe("false");
  expect(upload).toEqual({
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
    main_module: "worker.mjs",
    modules: [
      {
        name: "worker.mjs",
        content_type: "application/javascript+module",
        content_base64: "ZXhwb3J0IGRlZmF1bHQge30=",
      },
    ],
    bindings: [
      ...bindings.map(({ name }) => ({ name, type: "inherit", version_id: installed })),
      { name: "PAKSHI_VERSION", type: "version_metadata" },
    ],
  });
});

test("a Forms upgrade needs the installed replay secret", async () => {
  api(() => success({ id: installed, bindings: [{ name: "STAFF_SECRET", type: "secret_text" }] }));
  await expect(
    stageRuntimeUpgrade(auth, {
      name: "walks-runtime",
      versionId: installed,
      source: "new",
      project: "walks",
      forms: true,
      hasContent: false,
    }),
  ).rejects.toThrow(/Forms replay secret/);
});

test("an upgrade cannot replace a missing staff secret or inherit from a different version", async () => {
  for (const response of [
    { id: installed, bindings: [{ name: "STAFF_TOKEN", type: "secret_text" }] },
    { id: upgraded, bindings: [{ name: "STAFF_SECRET", type: "secret_text" }] },
  ]) {
    api((_request, path) =>
      path === versions + "/" + installed ? success(response) : success({ id: "staged" }),
    );
    await expect(
      stageRuntimeUpgrade(auth, {
        name: "walks-runtime",
        project: "walks",
        versionId: installed,
        source: "new",
        forms: false,
        hasContent: false,
      }),
    ).rejects.toThrow(/Runtime bindings/);
  }
});

test("the previous Runtime source must come from the exact version recorded in the ledger", async () => {
  let id = installed;
  api((request, path) =>
    path === versions + "/" + installed &&
    new URL(request.url).searchParams.get("include") === "modules"
      ? success({
          id,
          main_module: "worker.mjs",
          modules: [{ name: "worker.mjs", content_base64: "ZXhwb3J0IGRlZmF1bHQge30=" }],
        })
      : new Response(null, { status: 403 }),
  );
  expect(await readRuntimeSource(auth, "walks-runtime", installed)).toBe("export default {}");
  id = upgraded;
  await expect(readRuntimeSource(auth, "walks-runtime", installed)).rejects.toThrow(
    /Runtime source/,
  );
});

test("staging preserves both browser releases and gives the site only the private Runtime entrypoint", async () => {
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
  let metadata = "";
  let parts: string[] = [];
  api(async (request, path, body) => {
    if (path === "/workers/walks") return success({ tags: [owner] });
    if (path === "/scripts/walks/assets-upload-session") {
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
    if (request.method === "POST" && path === "/scripts/walks/versions") {
      metadata = readMetadata(body?.get("metadata"));
      parts = [...(body?.keys() ?? [])];
      return success({ id: "staged" });
    }
    return new Response(null, { status: 403 });
  });
  const previous = build("BOypkAGK");
  const id = await stageSite(auth, {
    name: "walks",
    owner,
    service: "walks-runtime",
    release: "deployment-1",
    deployment: 1,
    schema: "b".repeat(64),
    build: build("DWWq-3Ak"),
    previous: sealBuild({
      ...previous,
      assets: [
        ...previous.assets,
        { path: "assets/withdrawn.html", bytes: Buffer.from("removed") },
      ],
    }),
  });
  expect(id).toBe("staged");
  expect(paths.sort()).toEqual(["/assets/walk-BOypkAGK.js", "/assets/walk-DWWq-3Ak.js"]);
  expect(scripts.sort()).toEqual(["BOypkAGK", "DWWq-3Ak"]);
  expect(parts.sort()).toEqual(["metadata", "server.mjs"]);
  expect(JSON.parse(metadata)).toMatchObject({
    main_module: "server.mjs",
    assets: { jwt: "complete" },
    bindings: [
      {
        name: "PAKSHI",
        type: "service",
        service: "walks-runtime",
        entrypoint: "SiteApi",
        props: { release: "deployment-1" },
      },
      { name: "PAKSHI_BUILD_ID", type: "plain_text", text: build("DWWq-3Ak").id },
      { name: "PAKSHI_RELEASE", type: "plain_text", text: "deployment-1" },
    ],
  });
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
    build: sealBuild({ ...build("BOypkAGK"), config: { forms: withFiles } }),
  });
  expect(JSON.parse(metadata)).toMatchObject({ assets: { jwt: "cached" }, bindings: [service] });
});

test("a private Runtime gets host secrets and can send only to the approved address", async () => {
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
    formReplaySecret: "f".repeat(64),
    mode: "production",
    siteOrigin: "https://walks.example.org",
    config: { forms: { ...forms, notify: "staff" }, media: { id: "media" } },
    mediaBucketName: "walks-photos",
    email: { from: "bot@example.org", to: "walks@example.org", destination: "staff" },
  });
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "FORM_REPLAY_SECRET", type: "secret_text", text: "f".repeat(64) },
      { name: "STAFF_TOKEN", type: "secret_text", text: "staff-secret" },
      { name: "DB", type: "d1", id: "database" },
      { name: "MEDIA", type: "r2_bucket", bucket_name: "walks-photos" },
      { name: "SITE_ORIGIN", type: "plain_text", text: "https://walks.example.org" },
      { name: "PREVIEW", type: "json", json: true },
      { name: "EMAIL", type: "send_email", destination_address: "walks@example.org" },
    ]),
  });
});

const webhook = {
  destination: "dispatch",
  url: "https://hooks.pakshi.dev/enquiries?key=private",
  secret: "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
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
  formReplaySecret: "f".repeat(64),
  mode: "production",
  siteOrigin: "https://walks.example.org",
  config: { forms: { ...forms, webhook: "dispatch" } },
} as const;

test("only a production Runtime with webhooks enabled receives the private endpoint and signing key", async () => {
  let metadata = "";
  api((_request, _path, body) => {
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await publishRuntime(auth, { ...formsRuntime, webhook });
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "CONFIG", type: "json", json: formsRuntime.config },
      { name: "WEBHOOK_DESTINATION", type: "secret_text", text: "dispatch" },
      { name: "WEBHOOK_URL", type: "secret_text", text: webhook.url },
      { name: "WEBHOOK_SECRET", type: "secret_text", text: webhook.secret },
    ]),
  });
  for (const runtime of [
    { ...formsRuntime, mode: "simulated" as const },
    { ...formsRuntime, config: { forms } },
  ]) {
    await publishRuntime(auth, { ...runtime, webhook });
    expect(metadata).not.toContain("WEBHOOK_");
    expect(metadata).not.toContain(webhook.url);
    expect(metadata).not.toContain(webhook.secret);
  }
});

test("webhook configuration errors name the setting without disclosing host credentials", async () => {
  api(() => success({}));
  await expect(publishRuntime(auth, formsRuntime)).rejects.toThrow(/PAKSHI_WEBHOOK_DESTINATION/);
  for (const url of [
    "not a url",
    "http://hooks.pakshi.dev/",
    "https://name:password@hooks.pakshi.dev/",
    "https://hooks.pakshi.dev/#",
    "https://localhost/",
    "https://metadata.google.internal/",
    "https://printer.local/",
    "https://10.0.0.1/",
    "https://0x7f000001/",
    "https://[::1]/",
  ]) {
    const attempt = publishRuntime(auth, { ...formsRuntime, webhook: { ...webhook, url } });
    await expect(attempt).rejects.toThrow(/PAKSHI_WEBHOOK_URL/);
    await expect(attempt).rejects.toMatchObject({ message: expect.not.stringContaining(url) });
  }
  for (const secret of [
    webhook.secret.slice(6),
    webhook.secret.slice(0, -1),
    webhook.secret.slice(0, -2) + "9=",
    "whsec_c2hvcnQ=",
  ]) {
    const attempt = publishRuntime(auth, { ...formsRuntime, webhook: { ...webhook, secret } });
    await expect(attempt).rejects.toThrow(/PAKSHI_WEBHOOK_SECRET/);
    await expect(attempt).rejects.toMatchObject({ message: expect.not.stringContaining(secret) });
  }
});

test("Forms refuses missing, short or shared replay secrets", async () => {
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    preview: false,
    databaseId: "database",
    queueName: "walks-jobs",
    source: "export default {}",
    runId: "test",
    staffToken: "s".repeat(64),
    siteAuthSecret: "a".repeat(64),
    mode: "simulated",
    siteOrigin: "https://walks.example.org",
    config: { forms, auth: { id: "auth" } },
  } as const;
  for (const formReplaySecret of [undefined, "short", runtime.staffToken, runtime.siteAuthSecret]) {
    await expect(publishRuntime(auth, { ...runtime, formReplaySecret })).rejects.toThrow(
      /separate replay secret/,
    );
  }
});

test("only file-enabled Runtimes receive a dedicated private attachment bucket", async () => {
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    preview: false,
    databaseId: "database",
    queueName: "walks-jobs",
    source: "export default {}",
    runId: "test",
    staffToken: "staff-secret",
    formReplaySecret: "f".repeat(64),
    mode: "simulated",
    siteOrigin: "https://walks.example.org",
    config: { forms: withFiles, media: { id: "media" } },
    mediaBucketName: "walks-images",
  } as const;
  let metadata = "";
  api((_request, _path, body) => {
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await expect(publishRuntime(auth, runtime)).rejects.toThrow(/separate private R2/);
  await expect(
    publishRuntime(auth, { ...runtime, formFilesBucketName: "walks-images" }),
  ).rejects.toThrow(/separate private R2/);
  const storage = { ...runtime, formFilesBucketName: "walks-uploads" };
  await publishRuntime(auth, storage);
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "FORM_FILES", type: "r2_bucket", bucket_name: "walks-uploads" },
      { name: "MEDIA", type: "r2_bucket", bucket_name: "walks-images" },
    ]),
  });
  await publishRuntime(auth, { ...storage, config: { forms } });
  expect(metadata).not.toContain("r2_bucket");
});

test("Auth restricts the production sender and gives simulated Runtimes no mail binding", async () => {
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    preview: false,
    databaseId: "database",
    queueName: "walks-jobs",
    source: "export default {}",
    runId: "test",
    staffToken: "staff-secret",
    siteAuthSecret: "a".repeat(64),
    config: { auth: { id: "auth" } },
    siteOrigin: "https://walks.example.org",
    authEmailFrom: "login@example.org",
  } as const;
  let metadata = "";
  api((_request, _path, body) => {
    metadata = readMetadata(body?.get("metadata"));
    return success({ deployment_id: "deployed" });
  });
  await publishRuntime(auth, { ...runtime, mode: "production" });
  expect(JSON.parse(metadata)).toMatchObject({
    bindings: expect.arrayContaining([
      { name: "SITE_AUTH_SECRET", type: "secret_text", text: runtime.siteAuthSecret },
      { name: "AUTH_EMAIL", type: "send_email", allowed_sender_addresses: ["login@example.org"] },
      { name: "AUTH_EMAIL_FROM", type: "secret_text", text: "login@example.org" },
    ]),
  });
  await publishRuntime(auth, { ...runtime, mode: "simulated" });
  expect(metadata).toContain("SITE_AUTH_SECRET");
  expect(metadata).not.toContain("FORM_REPLAY_SECRET");
  expect(metadata).not.toContain("send_email");
  expect(metadata).not.toContain(runtime.authEmailFrom);
});

test("a delayed activation cannot revive a detached sign-in origin or revoke its replacement", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE site_auth_origin (singleton INTEGER PRIMARY KEY CHECK(singleton=1), origin TEXT, revision INTEGER NOT NULL); INSERT INTO site_auth_origin VALUES (1,NULL,0)",
  );
  const pending = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let delayed = true;
  const query = Schema.decodeUnknownSync(
    Schema.Struct({
      sql: Schema.String,
      params: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
    }),
  );
  api(async (request) => {
    if (
      request.headers.get("Authorization") !== "Bearer management-token" ||
      new URL(request.url).pathname !==
        `/client/v4/accounts/${auth.accountId}/d1/database/walks/query`
    )
      return new Response(null, { status: 403 });
    const { sql, params } = query(await request.json());
    const statement = db.prepare(sql);
    if (delayed && sql.startsWith("UPDATE")) {
      delayed = false;
      pending.resolve();
      await resume.promise;
    }
    return success([
      {
        success: true,
        results: statement.all(...params).map((row) => ({ revision: Number(row.revision) })),
      },
    ]);
  });
  const previous = { databaseId: "walks", hostname: "old.example.org" };
  const next = { databaseId: "walks", hostname: "maps.example.org" };
  const late = syncAuthOrigin(auth, { ...previous, active: true });
  await pending.promise;
  await syncAuthOrigin(auth, { ...previous, active: false });
  resume.resolve();
  await expect(late).rejects.toThrow(/D1/);
  const current = db.prepare("SELECT origin FROM site_auth_origin WHERE origin IS NOT NULL");
  expect(current.all()).toEqual([]);
  await syncAuthOrigin(auth, { ...previous, active: true });
  await syncAuthOrigin(auth, { ...next, active: true });
  await syncAuthOrigin(auth, { ...previous, active: false });
  expect(current.all()).toEqual([{ origin: "https://maps.example.org" }]);
  await syncAuthOrigin(auth, { ...next, active: false });
  expect(current.all()).toEqual([]);
  api(() => success([{ success: false }]));
  await expect(syncAuthOrigin(auth, { ...next, active: true })).rejects.toThrow(/D1/);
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
  await expect(activeDeployment(auth, "walks", owner, "only")).rejects.toThrow(
    /outside this ledger/u,
  );
});

test("an operator cannot back up another project's storage after a Runtime binding changes", async () => {
  const config = { forms: withFiles, media: { id: "media" } } as const;
  const runtime = {
    name: "walks",
    namespace: "runtimes",
    runId: "walks-installation",
    config,
    databaseId: "walks-d1",
    mediaBucketName: "walks-images",
    formFilesBucketName: "walks-files",
  };
  const database = { name: "DB", type: "d1", id: "walks-d1" };
  const files = { name: "FORM_FILES", type: "r2_bucket", bucket_name: "walks-files" };
  const media = { name: "MEDIA", type: "r2_bucket", bucket_name: "walks-images" };
  api((_request, path) =>
    path.endsWith("/settings")
      ? success({
          bindings: [
            database,
            media,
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
  media.bucket_name = "repairs-images";
  await expect(verifyRuntimeStorage(auth, runtime)).rejects.toThrow(/no longer matches/);
  media.bucket_name = "walks-images";
  database.id = "repairs-d1";
  await expect(verifyRuntimeStorage(auth, runtime)).rejects.toThrow(/no longer matches/);
});

test("a binding-only Runtime version keeps the deployed secrets and targets each revision Worker", async () => {
  const old = { name: "booking", sdk: "modules-v2", revision: "a".repeat(64) };
  const updated = { ...old, revision: "b".repeat(64) };
  const existing = [
    { name: "STAFF_SECRET", type: "secret_text" },
    { name: "DB", type: "d1" },
    { name: "PAKSHI_VERSION", type: "version_metadata" },
    { name: "WORKFLOW_ENVIRONMENT", type: "plain_text" },
    { name: "WORKFLOW_REVISIONS", type: "json" },
    { name: "WF_" + old.revision, type: "workflow" },
  ];
  let upload: Schema.Json | undefined;
  api(async (request, path) => {
    if (path === versions + "/" + installed && request.method === "GET")
      return success({ id: installed, bindings: existing });
    if (path === versions && request.method === "POST") {
      upload = Schema.decodeUnknownSync(Schema.Json)(await request.json());
      return success({ id: upgraded });
    }
    return new Response(null, { status: 403 });
  });
  await stageRuntimeUpgrade(auth, {
    name: "walks-runtime",
    versionId: installed,
    source: "trusted",
    project: "walks",
    forms: false,
    hasContent: false,
    workflows: [old, updated],
  });
  expect(upload).toMatchObject({
    bindings: [
      { name: "STAFF_SECRET", type: "inherit", version_id: installed },
      { name: "DB", type: "inherit", version_id: installed },
      { name: "SITE", type: "service", service: "walks" },
      { name: "PAKSHI_VERSION", type: "version_metadata" },
      { name: "WORKFLOW_ENVIRONMENT", type: "plain_text", text: "walks-runtime" },
      { name: "WORKFLOW_REVISIONS", type: "json", json: [old, updated] },
      {
        name: "WF_" + old.revision,
        type: "workflow",
        script_name: expect.stringMatching(/^pakshi-wf-/u),
      },
      {
        name: "WF_" + updated.revision,
        type: "workflow",
        script_name: expect.stringMatching(/^pakshi-wf-/u),
      },
    ],
  });
  const bindings = Schema.decodeUnknownSync(
    Schema.Struct({
      bindings: Schema.Array(
        Schema.Struct({
          type: Schema.String,
          script_name: Schema.optionalKey(Schema.String),
          workflow_name: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  )(upload).bindings.filter((binding) => binding.type === "workflow");
  expect(bindings[0]?.workflow_name).toEqual(bindings[0]?.script_name);
  expect(bindings[1]?.workflow_name).toEqual(bindings[1]?.script_name);
  expect(bindings[0]?.workflow_name).not.toBe(bindings[1]?.workflow_name);
});

test("a standalone workflow has only its revision-scoped SDK and registers the selected class", async () => {
  const bytes = Buffer.from("export class SiteWorkflow {}");
  const { revision } = workflowBundle("booking", bytes);
  const runtime = "walks-runtime";
  let worker: string | undefined;
  let upload: FormData | undefined;
  let registration: Schema.Json | undefined;
  let subdomain: Schema.Json | undefined;
  const binding = {
    name: "RUNTIME",
    type: "service",
    service: runtime,
    entrypoint: "WorkflowOperations",
    props: { revision },
  };
  api(async (request, path, body) => {
    const absent = () =>
      Response.json({ success: false, errors: [{ code: 10200 }] }, { status: 404 });
    if (path === "/workers" && request.method === "POST") {
      worker = Schema.decodeUnknownSync(Schema.Struct({ name: Schema.String }))(
        await request.json(),
      ).name;
      return success({ name: worker });
    }
    if (!worker) return absent();
    if (path === "/workers/" + worker) return success({ tags: [owner] });
    if (path === "/scripts/" + worker && request.method === "PUT") {
      upload = body;
      return success({});
    }
    if (path === `/scripts/${worker}/subdomain`) {
      subdomain = Schema.decodeUnknownSync(Schema.Json)(await request.json());
      return success({});
    }
    if (path === `/scripts/${worker}/deployments`)
      return success({
        deployments: [{ id: "live", versions: [{ version_id: installed, percentage: 100 }] }],
      });
    if (path === `/workers/${worker}/versions/${installed}`)
      return success({
        id: installed,
        main_module: "worker.mjs",
        modules: [{ name: "worker.mjs", content_base64: bytes.toString("base64") }],
      });
    if (path === `/scripts/${worker}/settings`) return success({ bindings: [binding] });
    if (path.endsWith("/workflows/" + worker)) {
      if (request.method === "PUT")
        registration = Schema.decodeUnknownSync(Schema.Json)(await request.json());
      return registration
        ? success({ name: worker, script_name: worker, class_name: "SiteWorkflow" })
        : absent();
    }
    return new Response(null, { status: 403 });
  });
  await installWorkflow(auth, { owner, runtime, revision, bytes });
  const metadata = JSON.parse(readMetadata(upload?.get("metadata")));
  expect(metadata.bindings).toEqual([binding]);
  expect(subdomain).toEqual({ enabled: false, previews_enabled: false });
  const code = upload?.get("worker.mjs");
  expect(code).toBeInstanceOf(Blob);
  expect(code instanceof Blob && Buffer.from(await code.arrayBuffer())).toEqual(bytes);
  expect(registration).toEqual({ script_name: worker, class_name: "SiteWorkflow" });
});

test("registration refuses to take over a workflow owned by a different Worker", async () => {
  api(() => success({ name: "walks", script_name: "tickets", class_name: "SiteWorkflow" }));
  await expect(
    registerWorkflow(auth, { name: "walks", className: "SiteWorkflow", mode: "install" }),
  ).rejects.toThrow(/expected Worker/u);
});
