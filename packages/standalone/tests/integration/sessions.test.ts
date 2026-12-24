import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { checkout as payments } from "@pakshi/payments";
import { StaffConfig } from "@repo/content-contract";
import type { ModuleBinding } from "@repo/protocol";
import { stageRuntimeUpgrade } from "@repo/publish-worker";
import { assembleRuntime, simulatedWorker } from "@repo/runtime-assembly";
import { connect } from "@repo/sdk-client";
import { deploy, readStandalone, reconcile, rollback, upgrade } from "@repo/standalone";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareWorkerConfig, type Response as WorkerResponse } from "miniflare";

import { cloud, local, publish, runtimeSource, save, target } from "./host.ts";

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
        Schema.Struct({
          type: Schema.Literal("service"),
          name: Schema.Literal("SITE"),
          service: Schema.Literal("walks"),
        }),
      ]),
    ),
    modules: Schema.Tuple([Schema.Struct({ content_base64: Schema.String })]),
  }),
);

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

async function installed(context: TestContext, config: Parameters<typeof save>[1]) {
  const { host } = cloud(context);
  const source = await runtimeSource();
  const options = {
    ...publish(save("members", config)),
    runtimeSource: source,
  };
  const release = await deploy(options, host);
  const staff = new URL(release.staff).origin;
  const site = new URL(release.site).origin;
  const authorization = readFileSync(release.headerFile, "utf8").slice("Authorization: ".length);
  const initial = simulatedWorker(
    await assembleRuntime(source, options.build.config),
    options.build.config,
    {
      runId: release.runId,
      token: authorization.slice("Bearer ".length),
      siteOrigin: site,
      publicUrl: staff + "/",
      ...(config?.auth && {
        siteAuthSecret: readFileSync(release.stateDirectory + "/site-auth.secret", "utf8"),
      }),
      staffSecret: randomUUID(),
    },
  );
  assert.ok(initial.env);
  const env = initial.env;
  env.STAFF_ORIGIN = { type: "text", value: staff };
  env.STAFF_PROJECT = { type: "text", value: release.name };
  env.DB = { type: "d1", id: release.databaseId };
  let runtime = new Miniflare(local(initial, site));
  context.after(() => runtime.dispose());
  async function restart() {
    await runtime.dispose();
    runtime = new Miniflare(local(initial, site));
    await runtime.ready;
  }

  const operator = { headers: { authorization } };
  const call = (operation: string, input: Schema.Json) =>
    runtime.dispatchFetch(staff + "/api/" + operation, {
      ...operator,
      method: "POST",
      body: JSON.stringify(input),
    });
  const initialized = await runtime.dispatchFetch(staff + "/initialize", {
    ...operator,
    method: "POST",
  });
  assert.equal(await initialized.text(), release.runId);
  const fetch = host.fetch;
  host.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== staff) return fetch(input, init);
    const response = await runtime.dispatchFetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      ...(request.body && { body: await request.text() }),
    });
    return new Response(await response.text(), { status: response.status });
  };
  async function login(email: string) {
    const requested = await runtime.dispatchFetch(
      site + "/__pakshi/auth/email-otp/send-verification-otp",
      post(site, { email, type: "sign-in" }),
    );
    assert.deepEqual(await requested.json(), { success: true });
    const inbox = await runtime.dispatchFetch(staff + "/test-auth-inbox", operator);
    const { messages } = Schema.decodeUnknownSync(
      Schema.Struct({
        messages: Schema.Array(Schema.Struct({ email: Schema.String, text: Schema.String })),
      }),
    )(await inbox.json());
    const message = messages.find((item) => item.email === email);
    const otp = message?.text.match(/\d{6}/u)?.[0];
    assert.ok(otp);
    const visitor = await runtime.dispatchFetch(
      site + "/__pakshi/auth/sign-in/email-otp",
      post(site, { email, otp }),
    );
    assert.equal(visitor.status, 200);
    return { cookie: cookies(visitor) };
  }
  return {
    host,
    options,
    release,
    initial,
    get runtime() {
      return runtime;
    },
    env,
    staff,
    site,
    operator,
    call,
    restart,
    login,
  };
}

const tax = { mode: "inclusive", rates: { standard: 2000 } } as const;
/** Studio reads its collections from the Content module of the live release. */
const calendar = (collections: Schema.JsonObject) => ({
  id: "content",
  runtime: "@pakshi/content-runtime",
  options: { defaultLocale: "en", locales: ["en"], collections },
});

const readConfig = Schema.decodeUnknownSync(StaffConfig);
/** The languages and collections Studio offers, as the site declares them. */
async function offered(response: Promise<WorkerResponse>) {
  const { collections, ...languages } = readConfig(await (await response).json());
  const declared = Object.entries(collections).map(
    ([name, { fieldsVersion: _version, ...definition }]) => [name, definition],
  );
  return { ...languages, collections: Object.fromEntries(declared) };
}

const offers = {
  audio: {
    title: "Harbour Loop",
    amount: 800,
    currency: "GBP",
    taxClass: "standard",
    fulfilment: { kind: "access", resource: "harbour-loop" },
  },
} as const;

async function audioShop(context: TestContext) {
  const { login, runtime, host, staff } = await installed(context, {
    auth: { id: "auth" },
    modules: [
      { id: "customers", runtime: "@pakshi/customers-runtime", options: {} },
      { id: "access", runtime: "@pakshi/access-runtime", options: {} },
      {
        id: "payments",
        runtime: "@pakshi/payments-runtime",
        options: { providers: [], presentation: "hosted", returnPath: "/checkout", offers, tax },
      },
    ],
  });
  const { PAKSHI } = await runtime.getBindings<{ PAKSHI: ModuleBinding }>("site");
  const db = await runtime.getD1Database("DB");
  const query = Schema.decodeUnknownSync(
    Schema.Struct({ sql: Schema.String, params: Schema.Array(Schema.String) }),
  );
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(
      new URL(request.url).pathname,
      `/client/v4/accounts/${target.accountId}/d1/database/db-1/query`,
    );
    const { sql, params } = query(await request.json());
    const { results } = await db
      .prepare(sql)
      .bind(...params)
      .all();
    return Response.json({ success: true, result: [{ success: true, results }] });
  };
  context.mock.method(globalThis, "fetch", send);
  async function inspect(reference: string) {
    const result = await readStandalone(target, { action: "inspect", reference }, host);
    assert.ok("purchase" in result);
    return result.purchase;
  }
  return { login, runtime, staff, PAKSHI, inspect };
}

await test("a support reference preserves the denied visit when the recipient's payment clears", async (context) => {
  const { login, runtime, staff, PAKSHI, inspect } = await audioShop(context);
  const { cookie } = await login("camille@example.com");
  const recipient = await auth()
    .client(connect(PAKSHI, "auth", { cookie }))
    .currentUser();
  assert.ok(recipient);
  const checkout = await payments({ offers, tax })
    .client(connect(PAKSHI, "payments", { cookie }))
    .start({ offer: "audio", recipient, idempotencyKey: randomUUID() });
  assert.ok(checkout.status === "ready" && checkout.action.kind === "hosted");
  const problem = { resource: "harbour-loop", checkoutId: checkout.checkoutId };
  const recipientAccess = access().client(connect(PAKSHI, "access", { cookie }));
  const other = access().client(
    connect(PAKSHI, "access", { cookie: (await login("sam@example.com")).cookie }),
  );
  const first = await recipientAccess.reportProblem(problem);
  const second = await other.reportProblem(problem);
  assert.ok(first.status === "reported" && second.status === "reported");
  assert.notEqual(first.reference, second.reference);

  assert.deepEqual(await inspect(first.reference), {
    payment: "pending",
    grant: "missing",
    recipientAccess: "denied",
    listenerAccess: "denied",
    reportedVisit: "denied",
    accountAtReport: "recipient",
  });
  const decision = await runtime.dispatchFetch(checkout.action.url, {
    method: "POST",
    redirect: "manual",
    headers: { origin: staff, "Content-Type": "application/x-www-form-urlencoded" },
    body: "decision=pay",
  });
  assert.equal(decision.status, 303);
  await context.waitFor(
    async () => assert.equal(await recipientAccess.has(problem.resource), true),
    { timeout: 10_000 },
  );
  assert.equal(await other.has(problem.resource), false);
  const paid = { payment: "verified", grant: "granted", recipientAccess: "granted" };
  assert.deepEqual(await inspect(first.reference), {
    ...paid,
    listenerAccess: "granted",
    reportedVisit: "denied",
    accountAtReport: "recipient",
  });
  assert.deepEqual(await inspect(second.reference), {
    ...paid,
    listenerAccess: "denied",
    reportedVisit: "denied",
    accountAtReport: "different",
  });
  assert.deepEqual(await inspect(checkout.checkoutId), {
    ...paid,
    listenerAccess: "unknown",
    reportedVisit: "unknown",
    accountAtReport: "unknown",
  });
});

await test("a report without a checkout records only the visit and expires before cleanup", async (context) => {
  const { login, PAKSHI, inspect } = await audioShop(context);
  const { cookie } = await login("sam@example.com");
  const listener = access().client(connect(PAKSHI, "access", { cookie }));
  const report = await listener.reportProblem({ resource: "harbour-loop" });
  assert.equal(report.status, "reported");
  const unknown = {
    payment: "unknown",
    grant: "unknown",
    recipientAccess: "unknown",
    accountAtReport: "unknown",
  };
  assert.deepEqual(await inspect(report.reference), {
    ...unknown,
    listenerAccess: "denied",
    reportedVisit: "denied",
  });
  context.mock.timers.enable({ apis: ["Date"], now: report.expiresAt });
  assert.deepEqual(await inspect(report.reference), {
    ...unknown,
    listenerAccess: "unknown",
    reportedVisit: "unknown",
  });
});

await test("a release needs the old storage keys to rename fields and can roll back without losing them", async (context) => {
  const point = { type: "text" } as const;
  const content = calendar({ walks: { publishing: true, fields: { meetingPoint: point } } });
  const data = (fields: Schema.JsonObject) => ({
    id: "data",
    runtime: "@pakshi/data-runtime",
    options: { collections: { bookings: { fields } }, published: [] },
  });
  const bookings = data({ guest: { type: "text" }, leader: { type: "text" } });
  const original = {
    auth: { id: "auth" },
    modules: [content, bookings],
  } as const;
  const { host, call, release } = await installed(context, original);
  const schema = () => offered(call("content/config", null));
  const drafts = async () =>
    (await call("content/list", { collection: "walks", locale: "en" })).json();
  const config = readConfig(await (await call("content/config", null)).json());
  const draft = await call("content/save", {
    collection: "walks",
    fieldsVersion: config.collections["walks"]?.fieldsVersion ?? "",
    locale: "en",
    data: { meetingPoint: "Clock tower" },
  });
  assert.partialDeepStrictEqual(await draft.json(), { status: "saved" });
  const booking = await call("data/create", {
    collection: "bookings",
    key: "first",
    values: { guest: "Mina", leader: "Ada" },
  });
  assert.partialDeepStrictEqual(await booking.json(), { status: "saved" });
  const renamed = calendar({
    walks: {
      publishing: true,
      fields: {
        startLocation: { ...point, key: "meetingPoint" },
        distanceKm: { type: "number" },
      },
    },
  });
  const ambiguous = calendar({ walks: { publishing: true, fields: { startLocation: point } } });
  await assert.rejects(
    deploy(publish(save("ambiguous", { ...original, modules: [ambiguous, bookings] })), host),
    /walks\.meeting_point.*key: "meeting_point"/u,
  );
  assert.deepEqual(await schema(), content.options);
  const next = {
    ...original,
    modules: [
      renamed,
      data({
        visitor: { type: "text", key: "guest" },
        guide: { type: "text", key: "leader" },
      }),
    ],
  } as const;
  const published = await deploy(publish(save("renamed", next)), host);
  assert.equal(published.runtimeVersion, release.runtimeVersion);
  assert.deepEqual(await schema(), renamed.options);
  assert.partialDeepStrictEqual(await drafts(), {
    items: [{ data: { startLocation: "Clock tower" } }],
  });
  const different = save("different", {
    ...next,
    modules: [renamed, data({ visitor: { type: "text", key: "guest" }, guide: { type: "text" } })],
  });
  await assert.rejects(deploy(publish(different), host), /bookings\.leader.*key: "leader"/u);
  const restored = await rollback(target, host);
  assert.equal(restored.buildId, release.buildId);
  assert.deepEqual(await schema(), content.options);
  assert.partialDeepStrictEqual(await drafts(), {
    items: [{ data: { meetingPoint: "Clock tower" } }],
  });
});

await test("reconciling an unsent collection change reopens Studio on the prior schema", async (context) => {
  const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
  const content = calendar({ walks });
  const { host, call, release } = await installed(context, { modules: [content] });
  const extra = { publishing: true, fields: { name: { type: "text" } } } as const;
  const expanded = calendar({ walks, guides: extra });
  const update = publish(save("guides", { modules: [expanded] }));
  const schema = () => call("content/config", null);
  const activate = host.activateWorker;
  host.activateWorker = async () => {
    throw new Error("Offline");
  };
  await assert.rejects(deploy(update, host), /Offline/u);
  assert.equal((await schema()).status, 503);
  const pending = await reconcile(target, host);
  assert.equal(pending.status, "pending");
  await reconcile({ ...target, confirmNotSent: "walks/" + pending.versionId }, host);
  assert.deepEqual(await offered(schema()), content.options);
  host.activateWorker = activate;
  const next = await deploy(update, host);
  assert.equal(next.runtimeVersion, release.runtimeVersion);
  assert.deepEqual(await offered(schema()), expanded.options);
  const previous = await rollback(target, host);
  assert.equal(previous.buildId, release.buildId);
  assert.deepEqual(await offered(schema()), content.options);
});

await test("Studio and visitor cookies survive activation of an upgraded Runtime on the same D1 database", async (context) => {
  const { host, options, release, initial, runtime, env, staff, site, operator, login } =
    await installed(context, { auth: { id: "auth" } });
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

  const { cookie: visitorCookie } = await login("visitor@example.com");
  const visitorSession = async () => {
    const response = await runtime.dispatchFetch(site + "/__pakshi/auth/get-session", {
      headers: { cookie: visitorCookie },
    });
    const Session = Schema.Struct({ user: Schema.Struct({ email: Schema.String }) });
    return Schema.decodeUnknownSync(Session)(await response.json());
  };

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
          if (entry.type === "service") {
            inherited[name] = { type: "worker", worker: "site" };
            continue;
          }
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
  const result = await upgrade(options, host);
  assert.equal(result.runtimeVersion, next);
  const staffSession = await runtime.dispatchFetch(staff + "/session", {
    headers: { cookie: staffCookie },
  });
  assert.equal(staffSession.status, 200);
  assert.deepEqual(await staffSession.json(), staffIdentity);
  assert.deepEqual(await visitorSession(), { user: { email: "visitor@example.com" } });
});
