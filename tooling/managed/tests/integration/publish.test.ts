import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

import {
  gatewayPropsSchema,
  readinessProof,
  runtimeName,
  siteName,
  type Route,
} from "@repo/domains";
import { encodeBuild, sealBuild, type ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

import { runOperator } from "../../src/index.ts";

const accountId = "a".repeat(32);
const installation = "private-aaaaaaaa";
const hostname = installation + "-site-walks.example.workers.dev";
const databaseId = "e91bdbb3-7cfe-47c7-bdc6-02541bc28718";
const originalRuntime = "runtime-production-walks";
const providers = {
  PAKSHI_AUTH_EMAIL_FROM: "login@example.org",
  PAKSHI_EMAIL_FROM: "forms@example.org",
  PAKSHI_FORMS_STAFF_EMAIL: "team@example.org",
  PAKSHI_FORMS_DISPATCH_URL: "https://hooks.pakshi.dev/walks?key=private",
  PAKSHI_FORMS_DISPATCH_SECRET: "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
};
const metadata = z.object({
  bindings: z.array(
    z.looseObject({ name: z.string(), type: z.string(), text: z.string().optional() }),
  ),
});

interface Current {
  route: Route | null;
  role: "owner" | "publisher";
}

interface Script {
  deployment: string;
  bindings: z.infer<typeof metadata>["bindings"];
}

interface Cloud extends Script {
  ready: string;
  delayed?: () => string;
  fault?:
    | "offline"
    | "reject"
    | "lose-reply"
    | "site-unavailable"
    | "replace-after-upload"
    | "replace-before-activation"
    | "replace-before-success"
    | "delay-upload"
    | "reject-initialize"
    | "wrong-run"
    | "lose-activation"
    | "wrong-gateway"
    | "replace-candidate"
    | "change-settings";
}

function build(
  layout: string,
  site?: ReleaseBuild["config"]["site"],
  asset?: string,
  settings?: ReleaseBuild["settings"],
) {
  const file = (path: string) => ({ path, bytes: Buffer.from(layout) });
  return sealBuild({
    config: {
      ...(site && { site }),
      auth: { id: "auth" },
      modules: [
        { id: "email", runtime: "@pakshi/email-runtime", options: {} },
        {
          id: "forms",
          runtime: "@pakshi/forms-runtime",
          options: {
            notify: "staff",
            webhook: "dispatch",
            definitions: {
              walk: { controls: ["text", "file"], required: {}, initialQuestions: [] },
            },
          },
        },
      ],
    },
    mainModule: "site.js",
    modules: [file("site.js")],
    assets: asset ? [{ path: asset, bytes: Buffer.from(asset) }] : [],
    source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
      file,
    ),
    ...(settings && { settings }),
  });
}

function operator(t: TestContext) {
  const state = mkdtempDisposableSync(join(tmpdir(), "managed-publish-"));
  const database = new DatabaseSync(":memory:");
  const original = process.env;
  t.after(() => {
    database.close();
    process.env = original;
    state.remove();
  });
  process.env = {
    ...original,
    ...providers,
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: "test-token",
    PAKSHI_OPERATOR: "club",
  };
  const credentials = join(state.path, "credentials");
  mkdirSync(credentials);
  for (const key of [
    "installation",
    "operator-club",
    "activation",
    "runtime-walks",
    "access-walks",
  ])
    writeFileSync(join(credentials, key), "a".repeat(64));
  const project = {
    project: "walks",
    owner: "club",
    environment: "production" as const,
    mode: "production",
  };
  const current: Current = { route: null, role: "owner" };
  const cloud: Cloud = { deployment: "", bindings: [], ready: "" };
  const scripts = new Map<string, Script>([[originalRuntime, cloud]]);
  const sites = new Map<
    string,
    {
      module: string;
      props: z.infer<typeof gatewayPropsSchema>;
      bindings: Script["bindings"];
    }
  >();
  const initialized = new Set<string>();
  const runId = (name: string) =>
    scripts.get(name)?.bindings.find((b) => b.name === "RUN_ID")?.text;
  const builds = new Map<string, Uint8Array>();
  const assets = new Set<string>();
  const output: string[] = [];
  t.mock.method(console, "log", (message: string) => output.push(message));
  const success = <T>(result: T) => Response.json({ success: true, result, errors: [] });
  const missing = () =>
    Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol === "data:") return new Response();
    const path = url.pathname.replace("/client/v4/accounts/" + accountId, "");
    if (url.hostname === hostname) {
      if (path === "/api/ready") return new Response(cloud.ready);
      if (path.startsWith("/assets/"))
        return assets.has(path) ? new Response(path.slice(1)) : new Response(null, { status: 404 });
      if (cloud.fault === "site-unavailable") return new Response(null, { status: 503 });
      if (cloud.fault === "replace-before-success") cloud.deployment = "out-of-band";
      if (cloud.fault === "change-settings")
        cloud.bindings = cloud.bindings.filter((b) => b.name !== "EMAIL");
      return new Response("Walks", {
        headers: { "X-Pakshi-Deployment": String(current.route?.deployment) },
      });
    }
    if (path === "/projects/walks") return Response.json({ ...current, ...project, hostname });
    if (path === "/projects/walks/upgrade-runtime") {
      if (request.headers.get("X-Pakshi-Activation") !== "a".repeat(64) || current.role !== "owner")
        return new Response("Forbidden", { status: 403 });
      if (request.method === "GET") return Response.json({ ...current, ...project, hostname });
      const plan = z
        .object({ attempt: z.uuidv4(), upgradeRuntime: z.literal(true) })
        .parse(await request.json());
      const name = runtimeName(project, plan.attempt);
      if (cloud.fault === "reject-initialize")
        return new Response("Cannot migrate", { status: 400 });
      if (cloud.fault === "wrong-run") return new Response("wrong");
      initialized.add(name);
      return new Response(runId(name));
    }
    if (path.startsWith("/projects/walks/builds/")) {
      const id = path.slice("/projects/walks/builds/".length);
      if (request.method === "PUT") {
        builds.set(id, new Uint8Array(await request.arrayBuffer()));
        return new Response(null, { status: 204 });
      }
      return new Response(builds.get(id), { headers: { "X-Pakshi-Uploaded-By": "club" } });
    }
    if (path === "/projects/walks/staff/initialize") {
      const name = current.route?.runtime ?? originalRuntime;
      initialized.add(name);
      return new Response(runId(name));
    }
    if (path === "/projects/walks/staff/schema/prepare") {
      if (request.headers.get("X-Pakshi-Activation") !== "a".repeat(64))
        return new Response("Forbidden", { status: 403 });
      return new Response(
        createHash("sha256")
          .update(await request.text())
          .digest("hex"),
      );
    }
    if (path === "/projects/walks/activate") {
      const plan = z
        .object({
          deployment: z.number(),
          buildId: z.string(),
          attempt: z.string(),
          expectedReady: z.string(),
          upgradeRuntime: z.literal(true).optional(),
        })
        .parse(await request.json());
      const release = {
        project: project.project,
        environment: project.environment,
        deployment: plan.deployment + 1,
        attempt: plan.attempt,
        buildId: plan.buildId,
      };
      const runtimeAttempt = plan.upgradeRuntime ? plan.attempt : current.route?.runtimeAttempt;
      const runtime = runtimeName(project, runtimeAttempt);
      const site = siteName(release);
      const props = sites.get(site)?.props;
      const id = runId(runtime);
      if (!props || props.runtime !== runtime || !id || !initialized.has(runtime))
        return new Response("No ready Runtime", { status: 502 });
      const { nonce, schema } = props;
      cloud.ready = readinessProof({ nonce, runId: id, runtimeAttempt, schema, site: props.site });
      if (cloud.ready !== plan.expectedReady) return new Response("Wrong proof", { status: 502 });
      current.route = {
        ...release,
        previousBuildId: plan.upgradeRuntime
          ? current.route?.previousBuildId
          : current.route?.buildId,
        schema,
        installationBuild: current.route?.installationBuild ?? plan.buildId,
        hostname,
        site,
        runtime,
        runtimeAttempt,
        activatedBy: "club",
        owner: "club",
        accessDigest: "b".repeat(64),
      };
      if (cloud.fault === "lose-activation") throw new Error("Lost activation reply");
      return Response.json(current.route);
    }
    if (path === "/workers/subdomain") return success({ subdomain: "example" });
    if (path === "/workers/workers/private-aaaaaaaa-api") return success({ tags: [installation] });
    if (path === "/workers/scripts/private-aaaaaaaa-api/deployments")
      return success({
        deployments: [{ id: "control", versions: [{ version_id: "v1", percentage: 100 }] }],
      });
    if (path === "/workers/workers/private-aaaaaaaa-api/versions/v1")
      return success({
        bindings: [
          { name: "RELEASES", type: "r2_bucket", bucket_name: "builds" },
          { name: "DRAFT_PREVIEWS", type: "r2_bucket", bucket_name: "drafts" },
          { name: "PRODUCTION_WORKFLOW_CODE", type: "r2_bucket", bucket_name: "live-code" },
          { name: "PREVIEW_WORKFLOW_CODE", type: "r2_bucket", bucket_name: "preview-code" },
          ...["production", "preview"].flatMap((stage) =>
            ["sites", "runtimes"].map((kind) => ({
              name: (stage + "_" + kind).toUpperCase(),
              type: "dispatch_namespace",
              namespace: stage + "-" + kind,
            })),
          ),
        ],
      });
    if (path === "/d1/database") {
      if (request.method === "GET") return success([]);
      const { name } = z.object({ name: z.string() }).parse(await request.json());
      return success({ name, uuid: databaseId });
    }
    if (path === "/d1/database/" + databaseId + "/query") {
      const { sql, params } = z
        .object({ sql: z.string(), params: z.array(z.string()) })
        .parse(await request.json());
      const results = database.prepare(sql).all(...params);
      return success([{ success: true, results }]);
    }
    if (path === "/r2/buckets" && request.method === "POST") {
      const { name } = z.object({ name: z.string() }).parse(await request.json());
      return success({ name, jurisdiction: "default", location: "APAC" });
    }
    if (path.startsWith("/r2/buckets/")) {
      if (path.endsWith("/domains/custom")) return success({ domains: [] });
      if (path.endsWith("/domains/managed")) return success({ enabled: false });
      if (path.endsWith("/lifecycle") || path.endsWith("/cors")) return success({ rules: [] });
      return Response.json({ success: false, errors: [{ code: 10006 }] }, { status: 404 });
    }
    const runtime =
      /^\/workers\/dispatch\/namespaces\/production-runtimes\/scripts\/([^/]+)(?:\/settings)?$/u.exec(
        path,
      )?.[1];
    if (runtime && request.method === "PUT") {
      if (cloud.fault === "offline") throw new Error("offline");
      if (cloud.fault === "reject")
        return Response.json(
          {
            success: false,
            errors: [{ code: 10021, message: providers.PAKSHI_FORMS_DISPATCH_SECRET }],
          },
          { status: 400 },
        );
      const body = init?.body;
      assert.ok(body instanceof FormData);
      const { bindings } = metadata.parse(JSON.parse(z.string().parse(body.get("metadata"))));
      const deployment = randomUUID();
      const commit = () => {
        if (runtime === originalRuntime) Object.assign(cloud, { deployment, bindings });
        else scripts.set(runtime, { deployment, bindings });
        return runtime;
      };
      if (cloud.fault === "delay-upload") {
        cloud.delayed = commit;
        throw new Error("Timed out");
      }
      commit();
      if (cloud.fault === "lose-reply") throw new Error("Lost reply");
      if (cloud.fault === "replace-after-upload") cloud.deployment = randomUUID();
      return success({ deployment_id: deployment });
    }
    if (runtime) {
      const script = scripts.get(runtime);
      if (!path.endsWith("/settings"))
        return script?.deployment
          ? success({ script: { deployment_id: script.deployment } })
          : success({ dispatch_namespace: "production-runtimes", script: null });
      return script?.deployment
        ? success({
            bindings: script.bindings.map(({ type, name, ...rest }) =>
              type === "secret_text" ? { type, name } : { type, name, ...rest },
            ),
          })
        : missing();
    }
    if (path.startsWith("/workers/dispatch/namespaces/production-sites/scripts/")) {
      if (path.endsWith("/assets-upload-session")) {
        const { manifest } = z
          .object({ manifest: z.record(z.string(), z.unknown()) })
          .parse(await request.json());
        assets.clear();
        for (const path of Object.keys(manifest)) assets.add(path);
        return success({ jwt: "completed", buckets: [] });
      }
      if (cloud.fault === "replace-before-activation") cloud.deployment = "out-of-band";
      if (path.endsWith("/bindings"))
        return success([
          {
            name: "PAKSHI",
            type: "service",
            service:
              cloud.fault === "wrong-gateway" ? "other" : installation + "-gateway-production",
          },
          ...(sites.get(path.split("/").at(-2) ?? "")?.bindings ?? []).flatMap(({ name, type }) =>
            type === "secret_text" ? [{ name, type }] : [],
          ),
        ]);
      if (request.method === "PUT") {
        const name = path.split("/").at(-1);
        const body = init?.body;
        assert.ok(name && body instanceof FormData);
        const worker = body.get("site.js");
        assert.ok(worker instanceof File);
        const { bindings } = metadata.parse(JSON.parse(z.string().parse(body.get("metadata"))));
        const props = gatewayPropsSchema.parse(bindings.find((b) => b.name === "PAKSHI")?.props);
        const candidate = scripts.get(props.runtime);
        if (cloud.fault === "replace-candidate" && candidate) candidate.deployment = "out-of-band";
        sites.set(name, { module: await worker.text(), props, bindings });
        return success({});
      }
    }
    throw new Error("Unexpected request " + path);
  };
  t.mock.method(globalThis, "fetch", send);
  function save(
    layout: string,
    site?: ReleaseBuild["config"]["site"],
    asset?: string,
    settings?: ReleaseBuild["settings"],
  ) {
    const release = build(layout, site, asset, settings);
    const file = join(state.path, release.id);
    writeFileSync(file, encodeBuild(release));
    return { id: release.id, file };
  }
  async function run(action: string, ...args: string[]) {
    writeFileSync(
      join(state.path, "host.json"),
      JSON.stringify({ name: "private", accountId, projects: [project] }),
    );
    return runOperator([state.path, action, "walks", ...args]);
  }
  const publish = (selection: string, ...flags: string[]) => run("publish", selection, ...flags);
  const upgrade = (...args: string[]) => run("upgrade-runtime", ...args);
  const ledger = join(state.path, "operator.sqlite");
  function withoutProviderRecord() {
    renameSync(ledger, ledger + ".backup");
    cloud.bindings = cloud.bindings.filter(({ name }) => name !== "PROVIDER_FINGERPRINT");
  }
  return {
    save,
    publish,
    upgrade,
    run,
    project,
    current,
    cloud,
    output,
    builds,
    assets,
    database,
    ledger,
    withoutProviderRecord,
    credentials,
    scripts,
    sites,
  };
}

await test("each published site calls back only to itself across rollback and republication", async (t) => {
  const { save, publish, current, cloud, sites } = operator(t);
  const original = save("ordinary prices");
  const sale = save("group offer", {
    handlers: ["hook:discount.group"],
    schedules: [],
  });
  await publish(original.file);
  const installed = cloud.deployment;
  await publish(sale.file);
  const first = current.route;
  assert.ok(first);
  assert.equal(sites.get(first.site)?.props.site, first.site);
  await publish(original.id);
  const removed = current.route;
  assert.ok(removed);
  assert.notEqual(removed.schema, first.schema);
  assert.equal(sites.get(removed.site)?.props.site, removed.site);
  await publish(sale.id);
  const next = current.route;
  assert.ok(next);
  assert.notEqual(next.site, first.site);
  assert.equal(next.schema, first.schema);
  assert.equal(sites.get(next.site)?.props.site, next.site);
  assert.equal(sites.get(first.site)?.props.site, first.site);
  assert.equal(cloud.deployment, installed);
});

await test("only the managed project owner can diagnose a paid purchase with a missing grant", async (t) => {
  const { save, publish, run, current, output, database } = operator(t);
  await publish(save("walks").file);
  const reference = "pk_c0632c63cfd7582a";
  database.exec(`
    CREATE TABLE customers_records(id TEXT, user_id TEXT);
    CREATE TABLE access_reports(reference TEXT, user_id TEXT, resource TEXT, checkout_id TEXT, granted INTEGER, expires_at INTEGER);
    CREATE TABLE payments_checkouts(checkout_id TEXT, status TEXT, buyer TEXT, terms TEXT);
    CREATE TABLE access_purchases(checkout_id TEXT, customer_id TEXT, resource TEXT, refunded_at INTEGER);
    CREATE TABLE access_memberships(checkout_id TEXT, customer_id TEXT, resource TEXT, starts_at INTEGER, ends_at INTEGER, revoked_at INTEGER);
    INSERT INTO customers_records VALUES ('recipient', 'listener');
    INSERT INTO access_reports VALUES ('${reference}', 'listener', 'harbour', 'second', 0, 9999999999999);
    INSERT INTO payments_checkouts VALUES ('second', 'paid', 'user:payer', '{"quote":{
      "amount":800,"recipientId":"recipient",
      "lines":[{"fulfilment":{"kind":"access","resource":"harbour"}}]
    }}');
    INSERT INTO access_memberships VALUES ('pass', 'recipient', 'harbour', 0, 9999999999999, NULL);
  `);
  current.role = "publisher";
  await assert.rejects(run("inspect", reference), /Only the project owner/u);
  current.role = "owner";
  await run("inspect", reference);
  const report = z
    .object({ receipt: z.null(), purchase: z.record(z.string(), z.string()) })
    .parse(JSON.parse(z.string().parse(output.at(-1))));
  assert.deepEqual(report.purchase, {
    payment: "verified",
    grant: "missing",
    recipientAccess: "granted",
    listenerAccess: "granted",
    reportedVisit: "denied",
    accountAtReport: "recipient",
  });
});

await test("a managed release cannot silently retain the previous webhook for a reused destination", async (t) => {
  const { save, publish, cloud, current, output, builds, ledger } = operator(t);
  const first = save("first");
  const next = save("next");
  await publish(first.file);
  const deployed = cloud.deployment;
  assert.equal(
    cloud.bindings.find((b) => b.name === "PAKSHI_FORMS_DISPATCH_URL")?.text,
    providers.PAKSHI_FORMS_DISPATCH_URL,
  );
  process.env.PAKSHI_FORMS_DISPATCH_URL = "https://hooks.pakshi.dev/another?key=private";
  const changedURL = process.env.PAKSHI_FORMS_DISPATCH_URL;
  await assert.rejects(publish(next.file), (error: Error) => {
    assert.match(error.message, /provider settings/u);
    assert.ok(!error.message.includes(changedURL));
    return true;
  });
  assert.equal(builds.has(next.id), false);
  assert.equal(current.route?.buildId, first.id);
  assert.equal(cloud.deployment, deployed);
  assert.ok(!output.join("").includes(next.id));
  const record = readFileSync(ledger);
  for (const value of [
    providers.PAKSHI_FORMS_DISPATCH_URL,
    providers.PAKSHI_FORMS_DISPATCH_SECRET,
    providers.PAKSHI_AUTH_EMAIL_FROM,
    providers.PAKSHI_FORMS_STAFF_EMAIL,
  ]) {
    assert.ok(!record.includes(value));
    assert.ok(!output.join("").includes(value));
  }
});

await test("a site's own settings reach only its Site Worker, and a new value needs no new build", async (t) => {
  const { save, publish, cloud, current, sites, output, builds, assets } = operator(t);
  const first = save("map", undefined, "assets/map-aaaaaaaa.js");
  const texting = save("texts", undefined, "assets/map-bbbbbbbb.js", {
    SMS_KEY: "text",
    SMS_URL: "url",
  });
  await publish(first.file);
  await assert.rejects(publish(texting.file), (error: Error) => {
    assert.match(error.message, /PAKSHI_SITE_SMS_KEY/u);
    assert.match(error.message, /PAKSHI_SITE_SMS_URL/u);
    return true;
  });
  Object.assign(process.env, {
    PAKSHI_SITE_SMS_KEY: "first-private-key",
    PAKSHI_SITE_SMS_URL: "sms.example",
  });
  await assert.rejects(publish(texting.file), (error: Error) => {
    assert.match(error.message, /PAKSHI_SITE_SMS_URL/u);
    assert.doesNotMatch(error.message, /PAKSHI_SITE_SMS_KEY|sms\.example\.$/u);
    return true;
  });
  assert.equal(builds.has(texting.id), false);
  assert.equal(current.route?.buildId, first.id);

  process.env.PAKSHI_SITE_SMS_URL = "https://sms.example/send";
  const values = () =>
    sites
      .get(current.route?.site ?? "")
      ?.bindings.flatMap(({ name, type, text }) => (type === "secret_text" ? [[name, text]] : []));
  await publish(texting.file);
  assert.deepEqual(values(), [
    ["PAKSHI_SITE_SMS_KEY", "first-private-key"],
    ["PAKSHI_SITE_SMS_URL", "https://sms.example/send"],
  ]);
  process.env.PAKSHI_SITE_SMS_KEY = "second-private-key";
  await publish(texting.id);
  assert.equal(current.route?.deployment, 3);
  assert.deepEqual(values()?.[0], ["PAKSHI_SITE_SMS_KEY", "second-private-key"]);
  assert.deepEqual([...assets].sort(), ["/assets/map-aaaaaaaa.js", "/assets/map-bbbbbbbb.js"]);
  assert.ok(cloud.bindings.every(({ name }) => !name.startsWith("PAKSHI_SITE_")));
  assert.doesNotMatch(output.join(""), /private-key/u);
});

await test("a new build may not contain a setting's value, but a rollback cannot be blocked by it", async (t) => {
  const { save, publish, current, builds } = operator(t);
  const contact = "+441632960123";
  const first = save(contact, undefined, undefined, { SMS_FROM: "text" });
  const next = save("texts", undefined, undefined, { SMS_FROM: "text" });
  process.env.PAKSHI_SITE_SMS_FROM = contact;
  await assert.rejects(publish(first.file), /PAKSHI_SITE_SMS_FROM/u);
  assert.equal(builds.has(first.id), false);
  process.env.PAKSHI_SITE_SMS_FROM = "+441632960999";
  await publish(first.file);
  await publish(next.file);
  process.env.PAKSHI_SITE_SMS_FROM = contact;
  await publish(first.id);
  assert.equal(current.route?.buildId, first.id);
});

await test("a preview without its own settings is refused with a warning about production keys", async (t) => {
  const { save, publish, project } = operator(t);
  project.mode = "simulated";
  const texting = save("texts", undefined, undefined, { SMS_KEY: "text" });
  await assert.rejects(
    publish(texting.file),
    /PAKSHI_SITE_SMS_KEY[\s\S]*never the one from production/u,
  );
});

await test("same-build retries and rollbacks keep the installed sign-in, mail and webhook credentials", async (t) => {
  const { save, publish, cloud, current } = operator(t);
  const first = save("map");
  const second = save("list");
  await publish(first.file);
  await publish(second.file);
  const deployment = cloud.deployment;
  for (const change of [
    { PAKSHI_AUTH_EMAIL_FROM: "replaced@example.org" },
    { PAKSHI_EMAIL_FROM: "replaced@example.org" },
    { PAKSHI_FORMS_STAFF_EMAIL: "replaced@example.org" },
    { PAKSHI_FORMS_DISPATCH_SECRET: "whsec_BAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=" },
  ]) {
    Object.assign(process.env, change);
    await assert.rejects(publish(second.id), /provider settings/u);
    await assert.rejects(publish(first.id), /provider settings/u);
    Object.assign(process.env, providers);
  }
  delete process.env.PAKSHI_FORMS_STAFF_EMAIL;
  await assert.rejects(publish(second.id), /provider settings/u);
  process.env.PAKSHI_FORMS_STAFF_EMAIL = providers.PAKSHI_FORMS_STAFF_EMAIL;
  assert.equal(current.route?.deployment, 2);
  await publish(first.id);
  assert.equal(current.route?.deployment, 3);
  assert.equal(current.route?.buildId, first.id);
  assert.equal(cloud.deployment, deployment);
});

await test("simulated projects ignore production credentials and reject a change of mode", async (t) => {
  const { save, publish, cloud, current, project } = operator(t);
  project.mode = "simulated";
  const first = save("map");
  await publish(first.file);
  for (const { name, type } of cloud.bindings) {
    assert.doesNotMatch(name, /^PAKSHI_|^AUTH_EMAIL|^EMAIL/u);
    assert.notEqual(type, "send_email");
  }
  process.env.PAKSHI_FORMS_DISPATCH_URL = "http://localhost";
  process.env.PAKSHI_EMAIL_FROM = "invalid";
  await publish(save("grid").file);
  assert.equal(current.route?.deployment, 2);
  Object.assign(process.env, providers);
  project.mode = "production";
  await assert.rejects(publish(first.id), /provider settings/u);
});

await test("a lost Runtime upload reply can resume with only its original settings and no replacement", async (t) => {
  const { save, publish, cloud, current } = operator(t);
  const first = save("map");
  cloud.fault = "lose-reply";
  await assert.rejects(publish(first.file), /did not respond/u);
  const deployment = cloud.deployment;
  assert.ok(deployment);
  assert.equal(current.route?.deployment ?? 0, 0);
  process.env.PAKSHI_FORMS_DISPATCH_URL = "https://hooks.pakshi.dev/new";
  await assert.rejects(publish(first.file), /provider settings/u);
  process.env.PAKSHI_FORMS_DISPATCH_URL = providers.PAKSHI_FORMS_DISPATCH_URL;
  await assert.rejects(publish(first.file), /--confirm-existing-runtime/u);
  await publish(first.file, "--confirm-existing-runtime", deployment);
  assert.equal(cloud.deployment, deployment);
  assert.equal(current.route?.buildId, first.id);
});

await test("an unresolved upload stays blocked until the owner confirms the exact unsent attempt", async (t) => {
  const { save, publish, cloud, current } = operator(t);
  const first = save("map");
  cloud.fault = "offline";
  await assert.rejects(publish(first.file), /did not respond/u);
  delete cloud.fault;
  process.env.PAKSHI_EMAIL_FROM = "changed@example.org";
  await assert.rejects(publish(first.file), /provider settings/u);
  process.env.PAKSHI_EMAIL_FROM = providers.PAKSHI_EMAIL_FROM;
  const flag = "--confirm-not-sent";
  let attempt = "";
  await assert.rejects(publish(first.file), (error: Error) => {
    attempt = /--confirm-not-sent ([a-f0-9-]+)/u.exec(error.message)?.[1] ?? "";
    return !!attempt;
  });
  assert.equal(cloud.deployment, "");
  await assert.rejects(publish(first.file, flag, "wrong"), /pending upload/u);
  current.role = "publisher";
  await assert.rejects(publish(first.file, flag, attempt), /project owner/u);
  current.role = "owner";
  await publish(first.file, flag, attempt);
  assert.equal(current.route?.buildId, first.id);
  await assert.rejects(publish(first.file, flag, attempt), /pending upload/u);
});

await test("a rejected first upload permits corrected settings and keeps provider errors private", async (t) => {
  const { save, publish, cloud } = operator(t);
  const first = save("map");
  cloud.fault = "reject";
  await assert.rejects(publish(first.file), (error: Error) => {
    assert.match(error.message, /HTTP 400/u);
    assert.ok(!error.message.includes(providers.PAKSHI_FORMS_DISPATCH_SECRET));
    return true;
  });
  delete cloud.fault;
  process.env.PAKSHI_FORMS_STAFF_EMAIL = "corrected@example.org";
  await publish(first.file);
  assert.equal(
    cloud.bindings.find((b) => b.name === "PAKSHI_FORMS_STAFF_EMAIL")?.text,
    "corrected@example.org",
  );
});

await test("an existing production Runtime needs the owner's confirmation of the exact installed deployment once", async (t) => {
  const { save, publish, cloud, current, withoutProviderRecord } = operator(t);
  const first = save("map");
  await publish(first.file);
  withoutProviderRecord();
  const deployed = cloud.deployment;
  const flag = "--confirm-existing-runtime";
  await assert.rejects(publish(first.id), /--confirm-existing-runtime/u);
  current.role = "publisher";
  await assert.rejects(publish(first.id, flag, deployed), /project owner/u);
  current.role = "owner";
  await assert.rejects(publish(first.id, flag, "stale"), /exact deployment/u);
  process.env.PAKSHI_AUTH_EMAIL_FROM = "changed@example.org";
  await assert.rejects(publish(first.id, flag, deployed), /provider settings/u);
  process.env.PAKSHI_AUTH_EMAIL_FROM = providers.PAKSHI_AUTH_EMAIL_FROM;
  cloud.fault = "site-unavailable";
  await assert.rejects(publish(first.id, flag, deployed), /not serving/u);
  delete cloud.fault;
  await publish(first.id, flag, deployed);
  await publish(save("list").file);
  assert.equal(cloud.deployment, deployed);
  process.env.PAKSHI_FORMS_DISPATCH_URL = "https://hooks.pakshi.dev/other";
  await assert.rejects(publish(first.id, flag, deployed), /provider settings/u);
  assert.equal(current.route?.deployment, 2);
});

await test("the installed fingerprint detects webhook drift even when the operator restores older local state", async (t) => {
  const { save, publish, cloud, ledger } = operator(t);
  const first = save("map");
  await publish(first.file);
  const deployed = cloud.deployment;
  renameSync(ledger, ledger + ".backup");
  process.env.PAKSHI_FORMS_DISPATCH_URL = "https://hooks.pakshi.dev/wrong";
  await assert.rejects(publish(first.id), /provider settings/u);
  process.env.PAKSHI_FORMS_DISPATCH_URL = providers.PAKSHI_FORMS_DISPATCH_URL;
  cloud.deployment = randomUUID();
  await assert.rejects(publish(first.id), /--confirm-existing-runtime/u);
  await assert.rejects(
    publish(first.id, "--confirm-existing-runtime", deployed),
    /exact deployment/u,
  );
  cloud.deployment = deployed;
  await publish(first.id, "--confirm-existing-runtime", deployed);
  assert.equal(cloud.deployment, deployed);
});

await test("a Runtime change during staging blocks activation and a change during verification blocks a success report", async (t) => {
  const { save, publish, cloud, current, output } = operator(t);
  const first = save("map");
  await publish(first.file);
  const installed = cloud.deployment;
  output.length = 0;
  cloud.fault = "replace-before-activation";
  await assert.rejects(publish(save("list").file), /Runtime/u);
  assert.equal(current.route?.buildId, first.id);
  cloud.deployment = installed;
  cloud.fault = "replace-before-success";
  await assert.rejects(publish(first.id), /Runtime/u);
  cloud.deployment = installed;
  cloud.fault = "change-settings";
  await assert.rejects(publish(first.id), /provider settings/u);
  assert.deepEqual(output, []);
});

await test("an unrecorded simulated Runtime can keep serving without an owner attesting to unused credentials", async (t) => {
  const { save, publish, project, cloud, withoutProviderRecord } = operator(t);
  project.mode = "simulated";
  const first = save("map");
  await publish(first.file);
  withoutProviderRecord();
  const deployed = cloud.deployment;
  project.mode = "production";
  await assert.rejects(publish(first.id), /provider settings/u);
  project.mode = "simulated";
  await publish(save("next").file);
  assert.equal(cloud.deployment, deployed);
});

await test("a saved site cannot treat a missing or changed provider fingerprint as an older Runtime", async (t) => {
  const { save, publish, cloud } = operator(t);
  const first = save("map");
  await publish(first.file);
  const fingerprint = cloud.bindings.find(({ name }) => name === "PROVIDER_FINGERPRINT");
  assert.ok(fingerprint);
  fingerprint.text = "another";
  await assert.rejects(publish(first.id), /provider settings/u);
  cloud.bindings = cloud.bindings.filter((binding) => binding !== fingerprint);
  await assert.rejects(publish(first.id), /provider settings/u);
});

await test("a missing script on a routed project cannot silently provision a new Runtime", async (t) => {
  const { save, publish, cloud, current, ledger } = operator(t);
  const first = save("map");
  await publish(first.file);
  renameSync(ledger, ledger + ".backup");
  cloud.deployment = "";
  await assert.rejects(publish(save("grid").file), /Runtime deployment/);
  assert.equal(current.route?.buildId, first.id);
  assert.equal(cloud.deployment, "");
});

await test("a replacement between upload and readback cannot become the approved Runtime", async (t) => {
  const { save, publish, cloud, current } = operator(t);
  const first = save("map");
  cloud.fault = "replace-after-upload";
  await assert.rejects(publish(first.file), /Runtime deployment/u);
  delete cloud.fault;
  await assert.rejects(publish(first.file), /Runtime deployment/u);
  assert.equal(current.route, null);
});

await test("a Runtime upgrade rebinds the exact saved site to the existing data and credentials", async (t) => {
  const { save, publish, upgrade, run, current, scripts, sites, output, cloud } = operator(t);
  const source = 'throw new Error("site code must never run in the operator")';
  const first = save(source);
  await publish(first.file);
  unlinkSync(first.file);
  const before = current.route;
  assert.ok(before);
  const original = cloud.deployment;
  await upgrade();
  const after = current.route;
  assert.ok(after);
  assert.equal(after.buildId, first.id);
  assert.equal(after.deployment, 2);
  assert.notEqual(after.site, before.site);
  assert.notEqual(after.runtime, before.runtime);
  assert.equal(cloud.deployment, original);
  assert.equal(sites.get(before.site)?.props.runtime, before.runtime);
  assert.equal(sites.get(after.site)?.props.runtime, after.runtime);
  assert.equal(sites.get(after.site)?.module, source);
  const next = scripts.get(after.runtime);
  assert.ok(next);
  assert.notEqual(next.deployment, original);
  assert.deepEqual(
    cloud.bindings.find((b) => b.name === "WORKFLOW_HOST"),
    {
      name: "WORKFLOW_HOST",
      type: "service",
      service: installation + "-workflows-production",
      props: { project: "walks", environment: "production" },
    },
  );
  assert.deepEqual(
    next.bindings.find((b) => b.name === "WORKFLOW_HOST"),
    {
      name: "WORKFLOW_HOST",
      type: "service",
      service: installation + "-workflows-production",
      props: { project: "walks", environment: "production", runtimeAttempt: after.runtimeAttempt },
    },
  );
  assert.equal(next.bindings.find((b) => b.name === "WORKFLOW_ENVIRONMENT")?.text, originalRuntime);
  for (const name of [
    "WORKFLOW_ENVIRONMENT",
    "DB",
    "FILES",
    "IMAGES",
    "LIMITER",
    "RUN_ID",
    "STAFF_TOKEN",
    "SITE_AUTH_SECRET",
    "EMAIL",
    "AUTH_EMAIL_FROM",
    "PAKSHI_EMAIL_FROM",
    "PAKSHI_FORMS_STAFF_EMAIL",
    "PAKSHI_FORMS_DISPATCH_SECRET",
    "PAKSHI_FORMS_DISPATCH_URL",
  ]) {
    const installed = cloud.bindings.find((b) => b.name === name);
    assert.ok(installed);
    assert.deepEqual(
      next.bindings.find((b) => b.name === name),
      installed,
    );
  }
  await run("inspect");
  const report = z
    .object({ identity: z.object({ runtimeVersion: z.string(), databaseId: z.string() }) })
    .parse(JSON.parse(z.string().parse(output.at(-1))));
  assert.equal(report.identity.runtimeVersion, next.deployment);
  assert.equal(report.identity.databaseId, databaseId);
});

await test("a Runtime upgrade keeps the chunks open tabs need after a rollback", async (t) => {
  const { save, publish, upgrade, assets, current } = operator(t);
  const first = save("Walks", undefined, "assets/map-aaaaaaaa.js");
  const second = save("Redesign", undefined, "assets/map-bbbbbbbb.js");
  await publish(first.file);
  await publish(second.file);
  await publish(first.id);
  const rollback = current.route;
  assert.ok(rollback);
  current.route = { ...rollback, previousBuildId: undefined };
  await assert.rejects(upgrade(), /previous build/u);
  assert.equal(current.route.site, rollback.site);
  await publish(second.id);
  await publish(first.id);
  await upgrade();
  assert.deepEqual([...assets].sort(), ["/assets/map-aaaaaaaa.js", "/assets/map-bbbbbbbb.js"]);
});

await test("a timed-out upgrade cannot replace the retried Runtime, even after a site rollback", async (t) => {
  const { save, publish, upgrade, current, scripts, sites, cloud } = operator(t);
  const first = save("first");
  await publish(first.file);
  cloud.fault = "delay-upload";
  await assert.rejects(upgrade(), /did not respond/u);
  assert.equal(current.route?.runtime, originalRuntime);
  delete cloud.fault;
  await upgrade();
  const live = current.route;
  assert.ok(live);
  const selected = scripts.get(live.runtime)?.deployment;
  await publish(save("second").file);
  await publish(first.id);
  assert.ok(cloud.delayed);
  const stale = cloud.delayed();
  assert.notEqual(stale, live.runtime);
  assert.notEqual(stale, originalRuntime);
  assert.equal(current.route?.deployment, 4);
  assert.equal(current.route?.buildId, first.id);
  assert.equal(current.route?.runtime, live.runtime);
  assert.equal(sites.get(current.route.site)?.props.runtime, live.runtime);
  assert.equal(scripts.get(live.runtime)?.deployment, selected);
  await publish(first.id);
  await upgrade();
  assert.equal(current.route.deployment, 5);
  assert.notEqual(current.route.runtime, live.runtime);
  assert.equal(scripts.get(live.runtime)?.deployment, selected);
});

await test("retrying a lost activation reply verifies the live upgrade without switching again", async (t) => {
  const { save, publish, upgrade, current, cloud } = operator(t);
  await publish(save("live").file);
  cloud.fault = "lose-activation";
  await assert.rejects(upgrade(), /Lost activation reply/u);
  const activated = current.route;
  assert.equal(activated?.deployment, 2);
  delete cloud.fault;
  await upgrade();
  assert.deepEqual(current.route, activated);
});

await test("an upgrade needs a live site, an owner, host approval and the original provider credentials", async (t) => {
  const { save, publish, upgrade, scripts, current, credentials } = operator(t);
  await assert.rejects(upgrade(), /Publish/u);
  const first = save("live");
  await publish(first.file);
  await assert.rejects(upgrade(first.file), /upgrade-runtime/u);
  current.role = "publisher";
  await assert.rejects(upgrade(), /Forbidden|owner/u);
  current.role = "owner";
  writeFileSync(join(credentials, "activation"), "e".repeat(64));
  await assert.rejects(upgrade(), /Forbidden/u);
  writeFileSync(join(credentials, "activation"), "a".repeat(64));
  process.env.PAKSHI_FORMS_DISPATCH_URL = "https://hooks.pakshi.dev/another";
  await assert.rejects(upgrade(), /provider settings/u);
  Object.assign(process.env, providers);
  unlinkSync(join(credentials, "site-auth-" + originalRuntime));
  await assert.rejects(upgrade(), /missing/u);
  assert.deepEqual([...scripts.keys()], [originalRuntime]);
  assert.equal(current.route?.deployment, 1);
});

await test("a live build with an unsupported SDK contract cannot stage a Runtime", async (t) => {
  const { save, publish, upgrade, scripts, builds, current } = operator(t);
  const first = save("live");
  await publish(first.file);
  const bytes = builds.get(first.id);
  assert.ok(bytes);
  const incompatible = Buffer.from(bytes).toString().replace("modules-v2", "modules-v1");
  builds.set(first.id, Buffer.from(incompatible));
  await assert.rejects(upgrade(), /modules-v2/u);
  assert.deepEqual([...scripts.keys()], [originalRuntime]);
  assert.equal(current.route?.deployment, 1);
});

await test("failed initialization, a wrong gateway or a replaced candidate leaves the live Runtime usable", async (t) => {
  const { save, publish, upgrade, current, cloud } = operator(t);
  const first = save("live");
  await publish(first.file);
  const live = current.route;
  for (const [fault, failure] of [
    ["reject-initialize", /Cannot migrate/u],
    ["wrong-run", /Runtime/u],
    ["wrong-gateway", /connection/u],
    ["replace-candidate", /deployment/u],
  ] as const) {
    cloud.fault = fault;
    await assert.rejects(upgrade(), failure);
    assert.deepEqual(current.route, live);
  }
  delete cloud.fault;
  await publish(save("new layout").file);
  assert.equal(current.route?.deployment, 2);
  assert.equal(current.route?.runtime, originalRuntime);
});

await test("the operator rejects a Runtime bound to the other workflow host", async (t) => {
  const { save, publish, cloud, current } = operator(t);
  const original = save("initial");
  await publish(original.file);
  const binding = cloud.bindings.find((item) => item.name === "WORKFLOW_HOST");
  assert.ok(binding);
  binding.service = installation + "-workflows-preview";
  await assert.rejects(publish(save("changed").file), /different workflow host/u);
  assert.equal(current.route?.buildId, original.id);
});
