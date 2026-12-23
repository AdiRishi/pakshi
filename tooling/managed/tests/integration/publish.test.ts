import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { siteName, type Route } from "@repo/domains";
import { encodeBuild, sealBuild } from "@repo/release-format";
import { z } from "zod";

import { runOperator } from "../../src/index.ts";

const accountId = "a".repeat(32);
const installation = "private-aaaaaaaa";
const hostname = installation + "-site-walks.example.workers.dev";
const databaseId = "e91bdbb3-7cfe-47c7-bdc6-02541bc28718";
const providers = {
  PAKSHI_AUTH_EMAIL_FROM: "login@example.org",
  PAKSHI_EMAIL_FROM: "forms@example.org",
  PAKSHI_EMAIL_TO: "team@example.org",
  PAKSHI_EMAIL_DESTINATION: "staff",
  PAKSHI_WEBHOOK_DESTINATION: "dispatch",
  PAKSHI_WEBHOOK_URL: "https://hooks.pakshi.dev/walks?key=private",
  PAKSHI_WEBHOOK_SECRET: "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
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

interface Cloud {
  deployment: string;
  bindings: z.infer<typeof metadata>["bindings"];
  ready: string;
  fault?:
    | "offline"
    | "reject"
    | "lose-reply"
    | "site-unavailable"
    | "replace-after-upload"
    | "replace-before-activation"
    | "replace-before-success"
    | "change-settings";
}

function build(layout: string) {
  const file = (path: string) => ({ path, bytes: Buffer.from(layout) });
  return sealBuild({
    config: {
      auth: { id: "auth" },
      forms: {
        id: "forms",
        notify: "staff",
        webhook: "dispatch",
        definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
      },
    },
    mainModule: "site.js",
    modules: [file("site.js")],
    assets: [],
    source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
      file,
    ),
  });
}

function operator(t: TestContext) {
  const state = mkdtempDisposableSync(join(tmpdir(), "managed-publish-"));
  const original = process.env;
  t.after(() => {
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
  const builds = new Map<string, Uint8Array>();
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
      if (cloud.fault === "site-unavailable") return new Response(null, { status: 503 });
      if (cloud.fault === "replace-before-success") cloud.deployment = "out-of-band";
      if (cloud.fault === "change-settings")
        cloud.bindings = cloud.bindings.filter((b) => b.name !== "EMAIL");
      return new Response("Walks", {
        headers: { "X-Pakshi-Deployment": String(current.route?.deployment) },
      });
    }
    if (path === "/projects/walks") return Response.json({ ...current, ...project, hostname });
    if (path.startsWith("/projects/walks/builds/")) {
      const id = path.slice("/projects/walks/builds/".length);
      if (request.method === "PUT") {
        builds.set(id, new Uint8Array(await request.arrayBuffer()));
        return new Response(null, { status: 204 });
      }
      return new Response(builds.get(id), { headers: { "X-Pakshi-Uploaded-By": "club" } });
    }
    if (path === "/projects/walks/staff/initialize")
      return new Response(cloud.bindings.find((b) => b.name === "RUN_ID")?.text);
    if (path === "/projects/walks/activate") {
      const plan = z
        .object({
          deployment: z.number(),
          buildId: z.string(),
          attempt: z.string(),
          expectedReady: z.string(),
        })
        .parse(await request.json());
      cloud.ready = plan.expectedReady;
      const release = {
        project: project.project,
        environment: project.environment,
        deployment: plan.deployment + 1,
        attempt: plan.attempt,
        buildId: plan.buildId,
      };
      current.route = {
        ...release,
        hostname,
        site: siteName(release),
        runtime: "runtime-production-walks",
        activatedBy: "club",
        owner: "club",
        accessDigest: "b".repeat(64),
      };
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
    const runtime =
      "/workers/dispatch/namespaces/production-runtimes/scripts/runtime-production-walks";
    if (path === runtime && request.method === "PUT") {
      if (cloud.fault === "offline") throw new Error("offline");
      if (cloud.fault === "reject")
        return Response.json(
          { success: false, errors: [{ code: 10021, message: providers.PAKSHI_WEBHOOK_SECRET }] },
          { status: 400 },
        );
      const body = init?.body;
      assert.ok(body instanceof FormData);
      cloud.bindings = metadata.parse(JSON.parse(z.string().parse(body.get("metadata")))).bindings;
      cloud.deployment = randomUUID();
      if (cloud.fault === "lose-reply") throw new Error("Lost reply");
      const deployment = cloud.deployment;
      if (cloud.fault === "replace-after-upload") cloud.deployment = randomUUID();
      return success({ deployment_id: deployment });
    }
    if (path === runtime)
      return cloud.deployment
        ? success({ script: { deployment_id: cloud.deployment } })
        : success({ dispatch_namespace: "production-runtimes", script: null });
    if (path === runtime + "/settings")
      return cloud.deployment
        ? success({
            bindings: cloud.bindings.map(({ type, name, ...rest }) =>
              type === "secret_text" ? { type, name } : { type, name, ...rest },
            ),
          })
        : missing();
    if (path.startsWith("/workers/dispatch/namespaces/production-sites/scripts/")) {
      if (cloud.fault === "replace-before-activation") cloud.deployment = "out-of-band";
      if (path.endsWith("/bindings"))
        return success([
          { name: "PAKSHI", type: "service", service: installation + "-gateway-production" },
        ]);
      if (request.method === "PUT") return success({});
    }
    throw new Error("Unexpected request " + path);
  };
  t.mock.method(globalThis, "fetch", send);
  function save(layout: string) {
    const release = build(layout);
    const file = join(state.path, release.id);
    writeFileSync(file, encodeBuild(release));
    return { id: release.id, file };
  }
  async function publish(selection: string, ...flags: string[]) {
    writeFileSync(
      join(state.path, "host.json"),
      JSON.stringify({ name: "private", accountId, projects: [project] }),
    );
    return runOperator([state.path, "publish", "walks", selection, ...flags]);
  }
  const ledger = join(state.path, "operator.sqlite");
  function withoutProviderRecord() {
    renameSync(ledger, ledger + ".backup");
    cloud.bindings = cloud.bindings.filter(({ name }) => name !== "PROVIDER_FINGERPRINT");
  }
  return { save, publish, project, current, cloud, output, builds, ledger, withoutProviderRecord };
}

await test("a managed release cannot silently retain the previous webhook for a reused destination", async (t) => {
  const { save, publish, cloud, current, output, builds, ledger } = operator(t);
  const first = save("first");
  const next = save("next");
  await publish(first.file);
  const deployed = cloud.deployment;
  assert.equal(
    cloud.bindings.find((b) => b.name === "WEBHOOK_URL")?.text,
    providers.PAKSHI_WEBHOOK_URL,
  );
  process.env.PAKSHI_WEBHOOK_URL = "https://hooks.pakshi.dev/another?key=private";
  const changedURL = process.env.PAKSHI_WEBHOOK_URL;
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
    providers.PAKSHI_WEBHOOK_URL,
    providers.PAKSHI_WEBHOOK_SECRET,
    providers.PAKSHI_AUTH_EMAIL_FROM,
    providers.PAKSHI_EMAIL_TO,
  ]) {
    assert.ok(!record.includes(value));
    assert.ok(!output.join("").includes(value));
  }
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
    { PAKSHI_EMAIL_TO: "replaced@example.org" },
    { PAKSHI_WEBHOOK_SECRET: "whsec_BAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=" },
  ]) {
    Object.assign(process.env, change);
    await assert.rejects(publish(second.id), /provider settings/u);
    await assert.rejects(publish(first.id), /provider settings/u);
    Object.assign(process.env, providers);
  }
  delete process.env.PAKSHI_EMAIL_TO;
  await assert.rejects(publish(second.id), /Cloudflare Email Service/u);
  process.env.PAKSHI_EMAIL_TO = providers.PAKSHI_EMAIL_TO;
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
    assert.doesNotMatch(name, /^WEBHOOK_|^AUTH_EMAIL|^EMAIL/u);
    assert.notEqual(type, "send_email");
  }
  process.env.PAKSHI_WEBHOOK_URL = "http://localhost";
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
  process.env.PAKSHI_WEBHOOK_URL = "https://hooks.pakshi.dev/new";
  await assert.rejects(publish(first.file), /provider settings/u);
  process.env.PAKSHI_WEBHOOK_URL = providers.PAKSHI_WEBHOOK_URL;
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
    assert.ok(!error.message.includes(providers.PAKSHI_WEBHOOK_SECRET));
    return true;
  });
  delete cloud.fault;
  process.env.PAKSHI_EMAIL_TO = "corrected@example.org";
  await publish(first.file);
  assert.equal(cloud.bindings.find((b) => b.name === "EMAIL_TO")?.text, "corrected@example.org");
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
  process.env.PAKSHI_WEBHOOK_URL = "https://hooks.pakshi.dev/other";
  await assert.rejects(publish(first.id, flag, deployed), /provider settings/u);
  assert.equal(current.route?.deployment, 2);
});

await test("the installed fingerprint detects webhook drift even when the operator restores older local state", async (t) => {
  const { save, publish, cloud, ledger } = operator(t);
  const first = save("map");
  await publish(first.file);
  const deployed = cloud.deployment;
  renameSync(ledger, ledger + ".backup");
  process.env.PAKSHI_WEBHOOK_URL = "https://hooks.pakshi.dev/wrong";
  await assert.rejects(publish(first.id), /provider settings/u);
  process.env.PAKSHI_WEBHOOK_URL = providers.PAKSHI_WEBHOOK_URL;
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
