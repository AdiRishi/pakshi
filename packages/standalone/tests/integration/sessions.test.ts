import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { checkout as payments } from "@pakshi/payments";
import type { ModuleBinding } from "@repo/protocol";
import { stageRuntimeUpgrade } from "@repo/publish-worker";
import { assembleRuntime, simulatedWorker } from "@repo/runtime-assembly";
import { connect } from "@repo/sdk-client";
import { backfill, deploy, readStandalone, reconcile, rollback, upgrade } from "@repo/standalone";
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
      paymentUrl: staff + "/",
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
    restart,
    login,
  };
}

const tax = { mode: "inclusive", rates: { standard: 2000 } } as const;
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
    access: { id: "access" },
    payments: {
      id: "payments",
      presentation: "hosted",
      returnPath: "/checkout",
      offers,
      tax,
    },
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
  await (await runtime.getWorker()).scheduled();
  assert.equal(await recipientAccess.has(problem.resource), true);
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
  const walks = { publishing: true, fields: { meetingPoint: point } } as const;
  const content = {
    id: "content",
    defaultLocale: "en",
    locales: ["en"],
    collections: { walks },
  } as const;
  const data = (fields: Schema.JsonObject) => ({
    id: "data",
    runtime: "@pakshi/data-runtime",
    options: { collections: { bookings: { fields } }, published: [] },
  });
  const original = {
    auth: { id: "auth" },
    modules: [data({ guest: { type: "text" }, leader: { type: "text" } })],
    content,
  } as const;
  const { host, runtime, staff, operator, release } = await installed(context, original);
  const schema = async () => (await runtime.dispatchFetch(staff + "/content", operator)).json();
  const drafts = async () =>
    (await runtime.dispatchFetch(staff + "/content/walks?locale=en", operator)).json();
  const draft = await runtime.dispatchFetch(staff + "/content/walks?field=meetingPoint", {
    ...operator,
    method: "POST",
    body: JSON.stringify({ locale: "en", data: { meetingPoint: "Clock tower" } }),
  });
  assert.ok(draft.ok);
  const booking = await runtime.dispatchFetch(staff + "/api/data/create", {
    ...operator,
    method: "POST",
    body: JSON.stringify({
      collection: "bookings",
      key: "first",
      values: { guest: "Mina", leader: "Ada" },
    }),
  });
  assert.partialDeepStrictEqual(await booking.json(), { status: "saved" });
  const renamed = {
    ...content,
    collections: {
      walks: {
        ...walks,
        fields: {
          startLocation: { ...point, key: "meetingPoint" },
          distanceKm: { type: "number" },
        },
      },
    },
  } as const;
  const ambiguous = {
    ...content,
    collections: { walks: { ...walks, fields: { startLocation: point } } },
  };
  await assert.rejects(
    deploy(publish(save("ambiguous", { ...original, content: ambiguous })), host),
    /walks\.meetingPoint.*key: "meetingPoint"/u,
  );
  assert.deepEqual(await schema(), content);
  const next = {
    ...original,
    content: renamed,
    modules: [
      data({
        visitor: { type: "text", key: "guest" },
        guide: { type: "text", key: "leader" },
      }),
    ],
  } as const;
  const published = await deploy(publish(save("renamed", next)), host);
  assert.equal(published.runtimeVersion, release.runtimeVersion);
  assert.deepEqual(await schema(), renamed);
  assert.partialDeepStrictEqual(await drafts(), {
    items: [{ data: { startLocation: "Clock tower" } }],
  });
  const different = save("different", {
    ...next,
    modules: [data({ visitor: { type: "text", key: "guest" }, guide: { type: "text" } })],
  });
  await assert.rejects(deploy(publish(different), host), /bookings\.leader.*key: "leader"/u);
  const restored = await rollback(target, host);
  assert.equal(restored.buildId, release.buildId);
  assert.deepEqual(await schema(), content);
  assert.partialDeepStrictEqual(await drafts(), {
    items: [{ data: { meetingPoint: "Clock tower" } }],
  });
});

const transform = `import { WorkerEntrypoint } from "cloudflare:workers";
export default class WalkLeaders extends WorkerEntrypoint {
  async transform({ records }) {
    const connected = await fetch("https://provider.example/").then(() => true, () => false);
    if (connected || Object.keys(this.env).length) throw new Error("Unexpected access");
    return records.map(({ id, value, ...extra }) => {
      if (Object.keys(extra).length) throw new Error("Unexpected draft fields");
      return { id, match: value.trim() };
    });
  }
}`;

const walkFields = { title: { type: "text" }, guide: { type: "text" } } as const;
const calendar = {
  id: "content",
  defaultLocale: "en",
  locales: ["en"],
  collections: { walks: { publishing: true, fields: walkFields } },
} as const;
const profiles = {
  content: {
    ...calendar,
    collections: {
      walks: {
        publishing: true,
        fields: { ...walkFields, leader: { type: "reference", collection: "leaders" } },
      },
      leaders: { publishing: true, fields: { name: { type: "text" } } },
    },
  },
} as const;
const mapping = {
  id: "walk-leaders",
  collection: "walks",
  source: "guide",
  reference: "leader",
  match: "name",
};

await test("the backfill endpoint rejects browser credentials, invalid results and substituted code", async (context) => {
  const { host, staff, operator } = await installed(context, profiles);
  const send = (script: string, headers: Record<string, string> = operator.headers) =>
    host.fetch(staff + "/schema/backfill", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...mapping, script }),
    });
  const read = async () => (await host.fetch(staff + "/content/walks?locale=en", operator)).json();
  const created = await host.fetch(staff + "/content/walks?field=title&field=guide&field=leader", {
    ...operator,
    method: "POST",
    body: JSON.stringify({ locale: "en", data: { guide: "Jo" } }),
  });
  assert.equal(created.status, 200);
  const before = await read();
  assert.equal((await send(transform, { ...operator.headers, origin: staff })).status, 401);
  const invalid = transform.replace(
    "match: value.trim()",
    'match: "Jo", sql: "DELETE FROM content_entries"',
  );
  const rejected = await send(invalid);
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /Invalid results/u);
  const replaced = await send(transform);
  assert.equal(replaced.status, 400);
  assert.match(await replaced.text(), /original Worker revision/u);
  assert.deepEqual(await read(), before);
});

await test("an operator resumes the original isolated Worker after a lost batch, a new release and a restart", async (context) => {
  const { host, staff, operator, restart } = await installed(context, { content: calendar });
  async function saveDraft(
    path: string,
    data: Schema.Json,
    previous?: { id: string; version: string },
  ) {
    const response = await host.fetch(staff + "/content/" + path, {
      ...operator,
      method: "POST",
      body: JSON.stringify({ ...previous, locale: "en", data }),
    });
    assert.equal(response.status, 200);
    return Schema.decodeUnknownSync(
      Schema.Struct({
        status: Schema.Literal("saved"),
        draft: Schema.Struct({ id: Schema.String }),
      }),
    )(await response.json()).draft;
  }
  for (let i = 0; i < 12; i++)
    await saveDraft("walks?field=title&field=guide", { title: "Walk " + i, guide: " Jo " });
  const job = { ...target, ...mapping };
  const path = "migrations/walk-leaders.mjs";
  const first = save("profiles", profiles, [{ path, bytes: Buffer.from(transform) }]);
  await deploy(publish(first), host);
  const jo = await saveDraft("leaders?field=name", { name: "Jo" });
  const hana = await saveDraft("leaders?field=name", { name: "Hana" });
  const readDrafts = Schema.decodeUnknownSync(
    Schema.Struct({
      items: Schema.Array(
        Schema.Struct({ id: Schema.String, version: Schema.String, data: Schema.JsonObject }),
      ),
    }),
  );
  async function walks() {
    const response = await host.fetch(staff + "/content/walks?locale=en", operator);
    return readDrafts(await response.json()).items;
  }

  const send = host.fetch;
  host.fetch = async (input, init) => {
    const response = await send(input, init);
    if (response.ok && new Request(input, init).url.endsWith("/schema/backfill"))
      throw new Error("Lost batch response");
    return response;
  };
  await assert.rejects(backfill(job, host), /Lost batch response/u);
  host.fetch = send;
  const complete = (await walks()).filter(({ data }) => data.leader === jo.id);
  assert.equal(complete.length, 10);
  const [edit, untouched] = complete;
  assert.ok(edit && untouched);

  const changed = transform.replace("value.trim()", '"Hana"');
  await deploy(publish(save("redesign", profiles, [{ path, bytes: Buffer.from(changed) }])), host);
  await restart();
  await saveDraft(
    "walks?field=title&field=guide&field=leader",
    { title: "Corrected", guide: "Hana", leader: null },
    edit,
  );
  const resume = () => backfill(job, host);
  assert.deepEqual(await resume(), { status: "pending", id: job.id, buildId: first.id });
  assert.equal((await walks()).find(({ id }) => id === edit.id)?.data.leader, null);
  assert.equal((await resume()).status, "pending");
  assert.equal((await resume()).status, "complete");
  const finished = await walks();
  assert.equal(finished.length, 12);
  assert.deepEqual(
    finished.find(({ id }) => id === untouched.id),
    untouched,
  );
  for (const { id, data } of finished) {
    if (id === edit.id)
      assert.deepEqual(data, { title: "Corrected", guide: "Hana", leader: hana.id });
    else assert.equal(data.leader, jo.id);
  }
});

await test("reconciling an unsent collection change reopens Studio on the prior schema", async (context) => {
  const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
  const content = {
    id: "content",
    defaultLocale: "en",
    locales: ["en"],
    collections: { walks },
  } as const;
  const { host, runtime, staff, operator, release } = await installed(context, { content });
  const extra = { publishing: true, fields: { name: { type: "text" } } } as const;
  const expanded = { ...content, collections: { walks, guides: extra } };
  const update = publish(save("guides", { content: expanded }));
  const schema = () => runtime.dispatchFetch(staff + "/content", operator);
  const activate = host.activateWorker;
  host.activateWorker = async () => {
    throw new Error("Offline");
  };
  await assert.rejects(deploy(update, host), /Offline/u);
  assert.equal((await schema()).status, 503);
  const pending = await reconcile(target, host);
  assert.equal(pending.status, "pending");
  await reconcile({ ...target, confirmNotSent: "walks/" + pending.versionId }, host);
  assert.deepEqual(await (await schema()).json(), content);
  host.activateWorker = activate;
  const next = await deploy(update, host);
  assert.equal(next.runtimeVersion, release.runtimeVersion);
  assert.deepEqual(await (await schema()).json(), expanded);
  const previous = await rollback(target, host);
  assert.equal(previous.buildId, release.buildId);
  assert.deepEqual(await (await schema()).json(), content);
});

await test("an interrupted switch keeps the editor paused until the live site can preview its drafts", async (context) => {
  const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
  const content = {
    id: "content",
    defaultLocale: "en",
    locales: ["en"],
    collections: { walks },
  } as const;
  const { host, runtime, staff, operator } = await installed(context, { content });
  const expanded = { ...content, collections: { walks, guides: walks } };
  const update = publish(save("add-guides", { content: expanded }));
  const send = host.fetch;
  host.fetch = (input, init) => {
    if (new URL(new Request(input, init).url).pathname === "/preview-release")
      throw new Error("Interrupted preview switch");
    return send(input, init);
  };
  for (const attempt of ["publish", "resume"]) {
    await assert.rejects(deploy(update, host), /Interrupted preview switch/u);
    assert.equal((await runtime.dispatchFetch(staff + "/content", operator)).status, 503, attempt);
  }
  host.fetch = send;
  await deploy(update, host);
  assert.deepEqual(
    await (await runtime.dispatchFetch(staff + "/content", operator)).json(),
    expanded,
  );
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
