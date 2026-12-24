import { createControl, type ControlConfig } from "@repo/cloud-client";
import { previewKey, siteName } from "@repo/domains";
import type { JobMessage, QueuedJob } from "@repo/jobs";
import { releaseId, type RuntimeConfig } from "@repo/module-plan";
import type { Session } from "@repo/permissions";
import { encodeBuild, sealBuild } from "@repo/release-format";
import type { CallSite } from "@repo/site-callbacks/types";
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import control from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      RELEASES: R2Bucket;
      DRAFT_PREVIEWS: R2Bucket;
      PRODUCTION_WORKFLOW_CODE: R2Bucket;
      PREVIEW_WORKFLOW_CODE: R2Bucket;
      STAFF_DB: D1Database;
      SCHEDULED: {
        deliver(site: CallSite, call: SiteCall): Promise<void>;
        publish(
          actors: string[],
          allows: (actor: string, permission: string) => Promise<boolean>,
        ): Promise<string[]>;
      };
    }
  }
}

type SiteCall = Parameters<CallSite>[0];

const bytes = (text: string) => new TextEncoder().encode(text);

type SiteOptions = NonNullable<RuntimeConfig["site"]>;

function build(version: string, site?: SiteOptions) {
  return sealBuild({
    mainModule: "index.js",
    config: {
      ...(site && { site }),
      modules: [
        {
          id: "forms",
          runtime: "@pakshi/forms-runtime",
          options: {
            definitions: {
              enquiry: {
                controls: ["integer"],
                required: { places: "integer" },
                initialQuestions: [{ id: "places", label: "Party size", control: "integer" }],
              },
            },
          },
        },
      ],
    },
    modules: [{ path: "index.js", bytes: bytes(`export default "${version}"`) }],
    assets: [],
    source: [
      { path: "AGENTS.md", bytes: bytes("Use pnpm.") },
      { path: "pnpm-lock.yaml", bytes: bytes('lockfileVersion: "9.0"') },
      { path: "package.json", bytes: bytes('{"name":"walks"}') },
      { path: "pakshi.config.ts", bytes: bytes("export default {}") },
      { path: "src/index.ts", bytes: bytes(version) },
    ],
  });
}

const first = build("original");
const second = build("redesign");
const target = { owner: "lee", hostname: "walks.example.com", environment: "production" } as const;
async function hash(token: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(token))).toHex();
}
const config: ControlConfig = {
  operators: await Promise.all(
    ["lee", "alex", "jo", "sam", "kim", "pat"].map(async (id) => ({
      id,
      tokenHash: await hash(id),
    })),
  ),
  projects: [
    {
      ...target,
      project: "walks",
      grants: [
        { operator: "alex", role: "builder" },
        { operator: "jo", role: "reader" },
        { operator: "sam", role: "staff" },
        { operator: "pat", role: "publisher" },
      ],
      accessDigest: await hash("gate"),
    },
    {
      project: "other",
      owner: "kim",
      hostname: "other.example.com",
      environment: "preview",
      expiresAt: 4102444800000,
      grants: [],
      accessDigest: await hash("other-gate"),
    },
  ],
};

interface LiveRelease {
  readonly id: string;
  readonly deployment: number;
  readonly site: CallSite;
}

function namespace(environment: string) {
  return {
    get(name: string) {
      return {
        async managedStaff({ id }: LiveRelease, request: Request) {
          const scoped = new Request(request);
          scoped.headers.set("X-Release", id);
          return this.fetch(scoped);
        },
        async fetch(request: Request) {
          const path = new URL(request.url).pathname;
          if (path === "/modules")
            return Response.json({
              modules: ["kennel", "content", "media"],
              permissions: [
                { id: "kennel.manage", label: "Manage the kennel" },
                { id: "content.edit", label: "Edit content" },
                { id: "content.publish", label: "Publish content" },
                { id: "media.manage", label: "Upload and organise images" },
              ],
            });
          if (path === "/api/content/preview")
            return Response.json({
              status: "issued",
              token: crypto.randomUUID(),
              expiresAt: Date.now() + 60_000,
              url: "https://walks.example.com/__pakshi/preview",
            });
          return Response.json({
            name,
            environment,
            path,
            release: request.headers.get("X-Release"),
            authorization: request.headers.get("Authorization"),
            cookie: request.headers.get("Cookie"),
            staff: request.headers.get("X-Pakshi-Staff"),
            permissions: request.headers.get("X-Pakshi-Permissions"),
            headers: Object.fromEntries(request.headers),
            body: await request.text(),
          });
        },
        async managedWebhook({ id }: LiveRelease, request: Request) {
          return Response.json({
            url: request.url,
            name,
            release: id,
            signature: request.headers.get("Stripe-Signature"),
            authorization: request.headers.get("Authorization"),
            cookie: request.headers.get("Cookie"),
            body: await request.text(),
          });
        },
        async managedJob() {
          return true;
        },
        async drain() {},
      };
    },
  };
}

const productionReady = await hash("walks-runtime");
const previewReady = await hash("other-runtime");

function sites(hostname: string, body: string, pageStatus = 200) {
  return {
    get() {
      return {
        async pakshi(): ReturnType<CallSite> {
          throw new Error("Unexpected call");
        },
        async fetch(request: Request) {
          if (
            request.method !== "GET" ||
            new URL(request.url).hostname !== hostname ||
            request.redirect !== "manual" ||
            [...request.headers].length > 0
          ) {
            return new Response(null, { status: 403 });
          }
          if (new URL(request.url).pathname === "/")
            return new Response(null, { status: pageStatus });
          return new Response(body);
        },
      };
    },
  };
}

function bindings(settings: ControlConfig) {
  return {
    INSTALLATION: "club",
    CONTROL: settings,
    ACTIVATION_TOKEN: "host",
    RELEASES: env.RELEASES,
    DRAFT_PREVIEWS: env.DRAFT_PREVIEWS,
    PRODUCTION_WORKFLOW_CODE: env.PRODUCTION_WORKFLOW_CODE,
    PREVIEW_WORKFLOW_CODE: env.PREVIEW_WORKFLOW_CODE,
    STAFF_DB: env.STAFF_DB,
    STAFF_ORIGIN: "https://control",
    STAFF_SECRET: "test-staff-secret-2df409ba26fd49188c71c55e",
    PRODUCTION_SITES: sites(target.hostname, productionReady),
    PREVIEW_SITES: sites("other.example.com", previewReady),
    PRODUCTION_RUNTIMES: namespace("production"),
    PREVIEW_RUNTIMES: namespace("preview"),
    STAFF_TOKENS: JSON.stringify({ walks: "runtime-credential", other: "other-credential" }),
  };
}

function send(request: Request, settings = config) {
  return control.fetch(request, bindings(settings));
}

function client(id: string, settings = config) {
  return createControl("https://control", id, (request) => send(request, settings));
}

const owner = client("lee");
const { id: schema } = await releaseId(first.config);
const plan = {
  ...target,
  schema,
  expectedReady: productionReady,
  attempt: crypto.randomUUID(),
  deployment: 0,
  buildId: first.id,
};

const as = (operator: string) => ({ Authorization: "Bearer " + operator });
const read = (project: string, path: string, headers: HeadersInit = {}) =>
  send(new Request(`https://control/projects/${project}/staff/${path}`, { headers }));

const staffBase = "https://control/projects/walks/staff/";

function post(
  path: string,
  headers: HeadersInit,
  body: Record<string, string | string[] | number>,
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Content-Type", "application/json");
  return send(
    new Request(staffBase + path, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(body),
    }),
  );
}

async function accept(invitation: Response, name: string) {
  expect(invitation.ok).toBe(true);
  const { token } = await invitation.json<{ token: string }>();
  const result = await post(
    "invitations/accept",
    { Origin: "https://control" },
    {
      token,
      name,
      password: "a long enough password",
    },
  );
  expect(result.ok).toBe(true);
  const Cookie = result.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  return { headers: { Cookie, Origin: "https://control" }, session: await result.json<Session>() };
}

async function inviteEditor(permissions = ["content.edit"]) {
  const admin = await accept(
    await post("bootstrap", as("lee"), { email: "lee@example.com" }),
    "Lee",
  );
  const reader = await accept(
    await post("invitations", admin.headers, {
      email: "reader@example.com",
      permissions,
    }),
    "Guide",
  );
  return { admin, reader };
}

it("limits source, uploads and publishing to the project's grants", async () => {
  await owner.upload("walks", first);
  await expect(client("invalid").get("walks", first.id)).rejects.toMatchObject({ status: 401 });
  await expect(client("kim").get("walks", first.id)).rejects.toMatchObject({ status: 403 });
  await expect(client("sam").list("walks")).rejects.toMatchObject({ status: 403 });
  await expect(client("jo").upload("walks", second)).rejects.toMatchObject({ status: 403 });
  await expect(client("alex").activate("walks", plan, "host")).rejects.toMatchObject({
    status: 403,
  });
  expect((await owner.current("walks")).route).toBeNull();
});

it("changes a live site only with the right role and the host's approval", async () => {
  const prepare = async (actor: string, token: string) =>
    (await post("schema/prepare", { ...as(actor), "X-Pakshi-Activation": token }, {})).status;
  expect(await prepare("lee", "")).toBe(403);
  expect(await prepare("alex", "host")).toBe(403);
  expect(await prepare("pat", "host")).toBe(200);

  await owner.upload("walks", first);
  await expect(owner.activate("walks", plan, "wrong")).rejects.toMatchObject({ status: 403 });
  const live = await client("pat").activate("walks", plan, "host");
  for (const [actor, token] of [
    ["pat", "host"],
    ["lee", ""],
  ] as const) {
    const caller = client(actor);
    await expect(caller.initializeRuntime("walks", upgrade, token)).rejects.toMatchObject({
      status: 403,
    });
    await expect(caller.activate("walks", upgrade, token)).rejects.toMatchObject({ status: 403 });
  }
  expect((await owner.current("walks")).route).toEqual(live);
});

it("keeps the source and first supplier of a build, and refuses a damaged one", async () => {
  const damaged = Uint8Array.from(encodeBuild(first));
  damaged[damaged.length - 1] = 0;
  const refused = await send(
    new Request(`https://control/projects/walks/builds/${first.id}`, {
      method: "PUT",
      body: damaged,
      headers: { "Content-Length": String(damaged.byteLength), ...as("lee") },
    }),
  );
  expect(refused.status).toBe(400);
  expect(await owner.list("walks")).toEqual([]);

  await client("alex").upload("walks", first);
  await owner.upload("walks", first);
  const { build, uploadedBy } = await client("jo").get("walks", first.id);
  expect(build.source).toEqual(first.source);
  expect(uploadedBy).toBe("alex");
  expect(await owner.list("walks")).toEqual([first.id]);
});

it("keeps staff on the active build's collections across a failed release and a rollback", async () => {
  const calendar = (fields: Record<string, { type: "text" | "number" }>) =>
    sealBuild({
      ...first,
      config: {
        modules: [
          {
            id: "content",
            runtime: "@pakshi/content-runtime",
            options: {
              locales: ["en"],
              defaultLocale: "en",
              collections: { walks: { publishing: true, fields } },
            },
          },
        ],
      },
    });
  const original = calendar({ title: { type: "text" } });
  const updated = calendar({ title: { type: "text" }, km: { type: "number" } });
  const { id: old } = await releaseId(original.config);
  const { id: next } = await releaseId(updated.config);
  const seen = async () => (await read("walks", "api/content/config", as("sam"))).json();
  await owner.upload("walks", original);
  await owner.upload("walks", updated);
  await owner.activate("walks", { ...plan, buildId: original.id, schema: old }, "host");
  const change = { ...plan, deployment: 1, buildId: updated.id, schema: next };
  await expect(owner.activate("walks", { ...change, schema: old }, "host")).rejects.toMatchObject({
    status: 409,
  });
  expect(await seen()).toMatchObject({ release: old });
  await owner.activate("walks", change, "host");
  expect(await seen()).toMatchObject({ release: next });
  const rollback = { ...plan, deployment: 2, buildId: original.id, schema: old };
  await owner.activate("walks", rollback, "host");
  expect(await seen()).toMatchObject({ release: old });
});

it("never lets a plan replace a release that went live after it was made", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  const publish = (buildId: string, deployment: number) =>
    owner.activate("walks", { ...plan, attempt: crypto.randomUUID(), buildId, deployment }, "host");
  const together = await Promise.allSettled([publish(first.id, 0), publish(second.id, 0)]);
  expect(together.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  await publish(first.id, 1);
  await publish(second.id, 2);
  const rollback = await publish(first.id, 3);
  await expect(publish(second.id, 2)).rejects.toMatchObject({ status: 409 });
  expect((await owner.current("walks")).route).toEqual(rollback);
});

it.each([
  ["has a broken homepage", productionReady, 500],
  ["answers from a different Runtime", previewReady, 200],
] as const)("keeps the live site when the candidate %s", async (_reason, proof, pageStatus) => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  const live = await owner.activate("walks", plan, "host");
  const change = { ...plan, deployment: 1, buildId: second.id };
  const candidate = siteName({ ...change, project: "walks", deployment: 2 });
  const host = createControl("https://control", "lee", (request) =>
    control.fetch(request, {
      ...bindings(config),
      PRODUCTION_SITES: {
        get: (name) =>
          (name === candidate
            ? sites(target.hostname, proof, pageStatus)
            : sites(target.hostname, productionReady)
          ).get(),
      },
    }),
  );
  await expect(host.activate("walks", change, "host")).rejects.toMatchObject({ status: 502 });
  expect((await owner.current("walks")).route).toEqual(live);
});

const upgrade = {
  ...plan,
  attempt: "06f6fa0c-6ade-4636-8d48-536c9c9d8065",
  deployment: 1,
  upgradeRuntime: true,
} as const;

it("moves staff to a new Runtime only once it is live, and keeps it through a site rollback", async () => {
  const upgraded = "runtime-6c66c75c5545b7fec9cd7f03fa1af53b9281df5c";
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  await owner.activate("walks", plan, "host");
  const seen = async () => (await read("walks", "api/content/config", as("sam"))).json();
  expect(JSON.parse(await owner.initializeRuntime("walks", upgrade, "host"))).toMatchObject({
    name: upgraded,
    path: "/initialize",
  });
  expect(await seen()).toMatchObject({ name: "runtime-production-walks" });
  await owner.activate("walks", upgrade, "host");
  expect(await seen()).toMatchObject({ name: upgraded });

  const publish = (buildId: string, deployment: number) =>
    client("pat").activate(
      "walks",
      { ...plan, attempt: crypto.randomUUID(), buildId, deployment },
      "host",
    );
  expect(await publish(second.id, 2)).toMatchObject({ runtime: upgraded });
  expect(await publish(first.id, 3)).toMatchObject({ deployment: 4, runtime: upgraded });
});

it("passes a provider's notice to the live release, without the browser's Studio session", async () => {
  const notify = () =>
    post(
      "webhooks/payments/stripe?account=walks",
      { Cookie: "staff=private", Authorization: "Basic provider", "Stripe-Signature": "signed" },
      {},
    );
  expect((await notify()).status).toBe(404);
  await owner.upload("walks", first);
  const route = await owner.activate("walks", plan, "host");
  expect(await (await notify()).json()).toEqual({
    url: "https://control/webhooks/payments/stripe?account=walks",
    name: route.runtime,
    release: route.schema,
    signature: "signed",
    authorization: "Basic provider",
    cookie: null,
    body: "{}",
  });
});

it("gives an operator their role's staff permissions, and none of the shop's", async () => {
  expect((await read("walks", "api/content/config", as("jo"))).status).toBe(403);
  const seen = async (project: string, actor: string) => {
    const response = await read(project, "api/payments/list", as(actor));
    return response.json<{ permissions: string }>();
  };
  const helper = await seen("walks", "sam");
  expect(helper).toMatchObject({
    environment: "production",
    authorization: "Bearer runtime-credential",
    permissions: expect.stringContaining('"content.edit","content.publish"'),
  });
  // The test inbox can hold sign-in codes, so only the project's owner reads it.
  expect(helper.permissions).not.toContain("email.test");
  const { permissions } = await seen("walks", "lee");
  expect(permissions).toContain("email.test");
  // The Runtime refuses these, because it knows which permission the operation needs.
  expect(permissions).not.toMatch(/payments|commerce/u);
  expect(await seen("other", "kim")).toMatchObject({
    environment: "preview",
    authorization: "Bearer other-credential",
  });
});

it("lets only the project's owner invite the first member, or reset a password with the host", async () => {
  const { reader } = await inviteEditor();
  const { email } = reader.session;
  const approval = { "X-Pakshi-Activation": "host" };
  for (const headers of [as("sam"), as("kim"), reader.headers]) {
    expect((await post("bootstrap", headers, { email })).status).toBe(403);
    expect((await post("password-resets", { ...headers, ...approval }, { email })).status).toBe(
      403,
    );
  }
  expect((await post("password-resets", as("lee"), { email })).status).toBe(403);
  expect((await post("password-resets", { ...as("lee"), ...approval }, { email })).status).toBe(
    200,
  );
  expect((await read("walks", "team", as("lee"))).status).toBe(403);
});

it("uses current project grants and sends only verified staff details to the Runtime", async () => {
  const { admin, reader } = await inviteEditor();
  const headers = {
    ...reader.headers,
    "X-Pakshi-Staff": admin.session.id,
    "X-Pakshi-Permissions": '["payments.refund"]',
  };
  const path = "api/content/config";
  expect(await (await read("walks", path, headers)).json()).toMatchObject({
    path: "/api/content/config",
    authorization: "Bearer runtime-credential",
    staff: reader.session.id,
    permissions: '["content.edit"]',
  });
  expect((await read("other", path, headers)).status).toBe(401);
  const removal = await send(
    new Request(staffBase + "team/" + reader.session.id, {
      headers: { ...admin.headers, "Content-Type": "application/json" },
      method: "DELETE",
    }),
  );
  expect(removal.ok).toBe(true);
  expect((await read("walks", path, headers)).status).toBe(401);
});

it("gives a module the headers and body of a raw request, but no header with authority", async () => {
  const { reader } = await inviteEditor();
  const upload = (headers: HeadersInit) =>
    send(new Request(staffBase + "api/maps/tiles", { method: "POST", headers, body: "a tile" }));
  const headers = {
    ...reader.headers,
    "X-Upload-Offset": "4096",
    "Sec-Fetch-Site": "same-origin",
    "X-Pakshi-Owner": "1",
    "X-Pakshi-Release": "forged",
  };
  const received = await (await upload(headers)).json<{ headers: Record<string, string> }>();
  expect(received).toMatchObject({
    body: "a tile",
    permissions: '["content.edit"]',
    headers: { "x-upload-offset": "4096", authorization: "Bearer runtime-credential" },
  });
  // The Runtime takes a browser's headers as a sign that the operator did not send the request.
  for (const name of ["cookie", "origin", "sec-fetch-site", "x-pakshi-owner", "x-pakshi-release"])
    expect(received.headers).not.toHaveProperty(name);
  expect((await upload({ ...headers, Origin: "https://walks.example.com" })).status).toBe(403);
});

it("serves Studio under the staff prefix and stops serving expired previews", async () => {
  const page = await read("walks", "studio/");
  expect(page.headers.get("Content-Type")).toContain("text/html");
  const expired = {
    ...config,
    projects: config.projects.map((p) =>
      p.environment === "preview" ? { ...p, expiresAt: 1 } : p,
    ),
  };
  const url = "https://control/projects/other/staff/";
  for (const path of ["studio/", "api/content/config"])
    expect((await send(new Request(url + path), expired)).status).toBe(410);
});

it("issues previews only on an active deployment and saves them for the dispatcher", async () => {
  const decision = { collection: "walks", id: "one", version: "v1", locale: "en" };
  const issue = () => post("api/content/preview", as("lee"), decision);
  expect((await issue()).status).toBe(404);
  await owner.upload("walks", first);
  const route = await owner.activate("walks", plan, "host");
  const grant = await (await issue()).json<{ url: string; token: string }>();
  expect(grant.url).toBe("https://walks.example.com/__pakshi/preview");
  expect(await env.DRAFT_PREVIEWS.head(previewKey(route, grant.token))).not.toBeNull();
});

/** One queue holds the jobs of every project. */
function queued(jobs: { environment: string; name: string }[]) {
  const settled: string[] = [];
  const batch: MessageBatch<JobMessage> = {
    queue: "jobs",
    messages: jobs.map(({ environment, name }) => ({
      id: environment,
      timestamp: new Date(),
      attempts: 1,
      body: { environment, id: environment, module: "site", name, payload: null },
      ack: () => void settled.push("ack " + environment),
      retry: () => void settled.push("retry " + environment),
    })),
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    ackAll() {},
    retryAll() {},
  };
  return { batch, settled };
}

it("answers whether a member may still publish when a job asks across RPC", async () => {
  await owner.upload("walks", first);
  await owner.activate("walks", plan, "host");
  const { admin, reader } = await inviteEditor(["content.publish"]);
  const authors = [admin.session.id, reader.session.id, "operator:sam", "operator:jo"];
  async function publish(settings: ControlConfig) {
    const published: string[] = [];
    const services = bindings(settings);
    const { batch } = queued([
      { environment: "runtime-production-walks-club", name: "publish-scheduled" },
    ]);
    await control.queue(batch, {
      ...services,
      PRODUCTION_RUNTIMES: {
        get: (name) => ({
          ...services.PRODUCTION_RUNTIMES.get(name),
          async managedJob(_release, _job, allows) {
            published.push(...(await env.SCHEDULED.publish(authors, allows)));
            return true;
          },
        }),
      },
    });
    return published;
  }
  expect(await publish(config)).toEqual([admin.session.id, reader.session.id, "operator:sam"]);
  await send(
    new Request(staffBase + "team/" + reader.session.id, {
      method: "DELETE",
      headers: { ...admin.headers, "Content-Type": "application/json" },
    }),
  );
  const revoked = { ...config, projects: config.projects.map((p) => ({ ...p, grants: [] })) };
  expect(await publish(revoked)).toEqual([admin.session.id]);
});

it("runs schedules and queued jobs on the live release of the right project", async () => {
  const report = build("weekly-report", {
    handlers: [],
    schedules: [{ name: "groups", timeZone: "Europe/London", cron: "0 9 * * MON" }],
  });
  const { id: weekly } = await releaseId(report.config);
  const call = { handler: "schedule:groups", input: null };
  const output: string[] = [];
  const drained: object[] = [];
  const services = bindings(config);
  const sitesOf = (stage: string, worker: ReturnType<typeof sites>) => ({
    get: (name: string) => ({
      ...worker.get(),
      async pakshi({ handler }: SiteCall) {
        output.push(`${stage} ${name} ${handler}`);
        return null;
      },
    }),
  });
  const runtimesOf = (worker: ReturnType<typeof namespace>) => ({
    get: (name: string) => ({
      ...worker.get(name),
      async managedJob({ site }: LiveRelease, { body }: QueuedJob) {
        if (body.name === "schedule:broken") throw new Error("The Runtime is unavailable.");
        await env.SCHEDULED.deliver(site, call);
        return true;
      },
      async drain({ id, deployment, site }: LiveRelease) {
        drained.push({ name, id, deployment });
        if (name === "runtime-production-walks") await env.SCHEDULED.deliver(site, call);
      },
    }),
  });
  const host = {
    ...services,
    PRODUCTION_SITES: sitesOf("production", services.PRODUCTION_SITES),
    PRODUCTION_RUNTIMES: runtimesOf(services.PRODUCTION_RUNTIMES),
    PREVIEW_SITES: sitesOf("preview", services.PREVIEW_SITES),
    PREVIEW_RUNTIMES: runtimesOf(services.PREVIEW_RUNTIMES),
  };
  const route = (request: Request) => control.fetch(request, host);
  const live = createControl("https://control", "lee", route);
  const draft = createControl("https://control", "kim", route);
  await live.upload("walks", report);
  await draft.upload("other", report);
  const activate = { ...plan, buildId: report.id, schema: weekly };
  const deployed = await live.activate("walks", activate, "host");
  const staged = await draft.activate(
    "other",
    {
      ...activate,
      environment: "preview",
      hostname: "other.example.com",
      owner: "kim",
      expectedReady: previewReady,
      attempt: crypto.randomUUID(),
    },
    "host",
  );

  const context = createExecutionContext();
  control.scheduled(createScheduledController(), host, context);
  await waitOnExecutionContext(context);
  expect(output).toEqual([`production ${deployed.site} schedule:groups`]);
  expect(drained).toHaveLength(2);
  expect(drained).toContainEqual({ name: deployed.runtime, id: weekly, deployment: 1 });
  expect(drained).toContainEqual({ name: staged.runtime, id: weekly, deployment: 1 });

  const { batch, settled } = queued([
    { environment: "runtime-production-walks-club", name: "schedule:broken" },
    { environment: "runtime-preview-other-club", name: "schedule:groups" },
    { environment: "runtime-preview-removed-club", name: "schedule:groups" },
  ]);
  await control.queue(batch, host);
  expect(output.slice(1)).toEqual([`preview ${staged.site} schedule:groups`]);
  // One job that cannot run leaves the others in the batch alone.
  expect(settled.toSorted()).toEqual([
    "ack runtime-preview-other-club",
    "ack runtime-preview-removed-club",
    "retry runtime-production-walks-club",
  ]);
});
