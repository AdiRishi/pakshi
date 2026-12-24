import { createControl, type ControlConfig } from "@repo/cloud-client";
import { siteName } from "@repo/domains";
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

function namespace(environment: string, pending = new Set<string>()) {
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
          if (path === "/api/media/upload") {
            const form = await request.formData();
            const original = form.get("original");
            if (!(original instanceof File)) return new Response(null, { status: 400 });
            return Response.json({
              original: original.name,
              bytes: [...(await original.bytes())],
              alt: form.get("alt"),
              cookie: request.headers.get("Cookie"),
              permissions: request.headers.get("X-Pakshi-Permissions"),
            });
          }
          if (path === "/api/media/file") {
            return new Response(Uint8Array.of(0, 42, 255), {
              headers: {
                "Content-Type": "image/png",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store",
              },
            });
          }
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
            search: new URL(request.url).search,
            release: request.headers.get("X-Release"),
            authorization: request.headers.get("Authorization"),
            cookie: request.headers.get("Cookie"),
            staff: request.headers.get("X-Pakshi-Staff"),
            permissions: request.headers.get("X-Pakshi-Permissions"),
            headers: Object.fromEntries(request.headers),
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
        async drain() {
          pending.delete(name);
        },
      };
    },
  };
}

const productionReady = await hash("walks-runtime");
const previewReady = await hash("other-runtime");

function sites(hostname: string, body: string, status = 200, pageStatus = 200) {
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
          return new Response(body, { status });
        },
      };
    },
  };
}

function bindings(settings: ControlConfig, pending?: Set<string>) {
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
    PRODUCTION_RUNTIMES: namespace("production", pending),
    PREVIEW_RUNTIMES: namespace("preview", pending),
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

it("requires approval from both the publisher and host to prepare collection changes", async () => {
  const prepare = (actor: string, token: string) =>
    send(
      new Request("https://control/projects/walks/staff/schema/prepare", {
        method: "POST",
        headers: { Authorization: "Bearer " + actor, "X-Pakshi-Activation": token },
      }),
    );
  expect((await prepare("lee", "")).status).toBe(403);
  expect((await prepare("sam", "host")).status).toBe(403);
  expect((await prepare("alex", "host")).status).toBe(403);
  const accepted = await prepare("pat", "host");
  expect(await accepted.json()).toMatchObject({
    path: "/schema/prepare",
    authorization: "Bearer runtime-credential",
  });
});

it("keeps staff on the active build's collections across a failed release and a rollback", async () => {
  const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
  const calendar = (distance: boolean) => {
    const fields = distance ? { ...walks.fields, km: { type: "number" } as const } : walks.fields;
    const content = {
      id: "content",
      runtime: "@pakshi/content-runtime",
      options: {
        locales: ["en"],
        defaultLocale: "en",
        collections: { walks: { ...walks, fields } },
      },
    } as const;
    return sealBuild({ ...first, config: { modules: [content] } });
  };
  const original = calendar(false);
  const updated = calendar(true);
  const { id: old } = await releaseId(original.config);
  const { id: next } = await releaseId(updated.config);
  const staff = async () => {
    const result = await send(
      new Request("https://control/projects/walks/staff/api/content/config", {
        headers: { Authorization: "Bearer sam", "X-Release": "unsolicited" },
      }),
    );
    return result.json();
  };
  await owner.upload("walks", original);
  await owner.upload("walks", updated);
  await owner.activate("walks", { ...plan, buildId: original.id, schema: old }, "host");
  const change = { ...plan, deployment: 1, buildId: updated.id, schema: next };
  await expect(owner.activate("walks", { ...change, schema: old }, "host")).rejects.toMatchObject({
    status: 409,
  });
  expect(await staff()).toMatchObject({ release: old });
  const route = await owner.activate("walks", change, "host");
  expect(route.installationBuild).toBe(original.id);
  expect(await staff()).toMatchObject({ release: next });
  const rollback = { ...plan, deployment: 2, buildId: original.id };
  await expect(
    owner.activate("walks", { ...rollback, schema: next }, "host"),
  ).rejects.toMatchObject({ status: 409 });
  expect(await staff()).toMatchObject({ release: next });
  await owner.activate("walks", { ...rollback, schema: old }, "host");
  expect(await staff()).toMatchObject({ release: old });
});

it("passes a provider's notice to the live release, without the browser's Studio session", async () => {
  const address = "https://control/projects/walks/staff/webhooks/payments/stripe?account=walks";
  const notify = (url = address) =>
    send(
      new Request(url, {
        method: "POST",
        headers: {
          Cookie: "staff=private",
          Authorization: "Basic provider",
          "Stripe-Signature": "signed",
        },
        body: "{}",
      }),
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
  expect((await notify(address.replace("walks/staff", "other/staff"))).status).toBe(404);
});

it("reads the active project when a new control address is still propagating", async () => {
  let available = false;
  const host = createControl("https://control", "lee", async (request) => {
    if (available) return send(request);
    available = true;
    return new Response("Script not found", { status: 500 });
  });
  expect(await host.current("walks")).toMatchObject({ owner: "lee", role: "owner", route: null });
});

it("resends the sealed build after an edge serves its own missing-worker page", async () => {
  let ready = false;
  const host = createControl("https://control", "lee", async (request) => {
    if (ready) return send(request);
    ready = true;
    await request.arrayBuffer();
    return new Response("<title>Page not found</title>", {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });
  await host.upload("walks", first);
  expect((await owner.get("walks", first.id)).build.id).toBe(first.id);
});

it("keeps the source and first supplier when a different operator retries an upload", async () => {
  await client("alex").upload("walks", first);
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  const { build, uploadedBy } = await client("jo").get("walks", first.id);
  expect(build.source).toEqual(first.source);
  expect(uploadedBy).toBe("alex");
  expect(await owner.list("walks")).toEqual([first.id, second.id].sort());
});

it("rejects a corrupted source before the build becomes deployable", async () => {
  const body = Uint8Array.from(encodeBuild(first));
  body[body.length - 1] = 0;
  const response = await send(
    new Request(`https://control/projects/walks/builds/${first.id}`, {
      method: "PUT",
      body,
      headers: { "Content-Length": String(body.byteLength), Authorization: "Bearer lee" },
    }),
  );
  expect(response.status).toBe(400);
  expect(await owner.list("walks")).toEqual([]);
  await expect(owner.activate("walks", plan, "host")).rejects.toMatchObject({ status: 404 });
});

it("limits source, upload and publication rights to the project's grants", async () => {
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

it("rejects a revoked grant or changed ownership before switching", async () => {
  await owner.upload("walks", first);
  const publisher = client("alex", {
    ...config,
    projects: config.projects.map((p) => ({
      ...p,
      grants: [{ operator: "alex", role: "publisher" }],
    })),
  });
  expect((await publisher.current("walks")).role).toBe("publisher");
  await expect(client("alex").activate("walks", plan, "host")).rejects.toMatchObject({
    status: 403,
  });
  await expect(owner.activate("walks", { ...plan, owner: "kim" }, "host")).rejects.toMatchObject({
    status: 409,
  });
  expect((await owner.current("walks")).route).toBeNull();
});

it("requires a host approval even for an owner", async () => {
  await owner.upload("walks", first);
  await expect(owner.activate("walks", plan, "wrong")).rejects.toMatchObject({ status: 403 });
  await expect(owner.activate("walks", plan, "")).rejects.toMatchObject({ status: 403 });
  expect((await owner.current("walks")).route).toBeNull();
});

it("admits only one of two simultaneous first deployments", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  const results = await Promise.allSettled([
    owner.activate("walks", plan, "host"),
    owner.activate("walks", { ...plan, buildId: second.id, attempt: crypto.randomUUID() }, "host"),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await owner.current("walks")).route?.deployment).toBe(1);
});

it("keeps a rollback live when a delayed plan sees the same build ID again", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  await owner.activate("walks", plan, "host");
  const delayed = { ...plan, deployment: 1, buildId: second.id, attempt: crypto.randomUUID() };
  await owner.activate("walks", { ...delayed, attempt: crypto.randomUUID() }, "host");
  await owner.activate("walks", { ...plan, deployment: 2, attempt: crypto.randomUUID() }, "host");
  await expect(owner.activate("walks", delayed, "host")).rejects.toMatchObject({ status: 409 });
  expect((await owner.current("walks")).route).toMatchObject({ deployment: 3, buildId: first.id });
});

const upgrade = {
  ...plan,
  attempt: "06f6fa0c-6ade-4636-8d48-536c9c9d8065",
  deployment: 1,
  upgradeRuntime: true,
} as const;
const upgraded = "runtime-6c66c75c5545b7fec9cd7f03fa1af53b9281df5c";

it("keeps ordinary activation UUIDs valid while requiring a random Runtime attempt", async () => {
  await owner.upload("walks", first);
  const attempt = "018e766d-bd45-7f0c-9d91-5762bf6aeb17";
  const live = await owner.activate("walks", { ...plan, attempt }, "host");
  await expect(owner.activate("walks", { ...upgrade, attempt }, "host")).rejects.toMatchObject({
    status: 400,
  });
  expect((await owner.current("walks")).route).toEqual(live);
});

it("requires both the project owner and host for every step of a Runtime upgrade", async () => {
  await owner.upload("walks", first);
  const live = await owner.activate("walks", plan, "host");
  for (const [actor, token] of [
    ["pat", "host"],
    ["lee", "wrong"],
    ["lee", ""],
  ] as const) {
    const caller = client(actor);
    await expect(caller.upgradeTarget("walks", token)).rejects.toMatchObject({ status: 403 });
    await expect(caller.initializeRuntime("walks", upgrade, token)).rejects.toMatchObject({
      status: 403,
    });
    await expect(caller.activate("walks", upgrade, token)).rejects.toMatchObject({ status: 403 });
  }
  expect((await owner.upgradeTarget("walks", "host")).route).toEqual(live);
});

it("refuses a Runtime upgrade without the exact current release", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  await expect(
    owner.activate("walks", { ...upgrade, deployment: 0 }, "host"),
  ).rejects.toMatchObject({ status: 409 });
  const live = await owner.activate("walks", plan, "host");
  for (const change of [{ buildId: second.id }, { deployment: 0 }, { owner: "kim" }]) {
    const stale = { ...upgrade, ...change };
    await expect(owner.initializeRuntime("walks", stale, "host")).rejects.toMatchObject({
      status: 409,
    });
    await expect(owner.activate("walks", stale, "host")).rejects.toMatchObject({ status: 409 });
  }
  const forged = { ...upgrade, runtime: "runtime-production-other" };
  await expect(owner.initializeRuntime("walks", forged, "host")).rejects.toMatchObject({
    status: 400,
  });
  await expect(owner.activate("walks", forged, "host")).rejects.toMatchObject({ status: 400 });
  expect((await owner.current("walks")).route).toEqual(live);
});

it("stages privately and switches staff, scheduled work and the sealed site together", async () => {
  await owner.upload("walks", first);
  const live = await owner.activate("walks", plan, "host");
  const staff = async () => {
    const result = await send(
      new Request("https://control/projects/walks/staff/api/content/config", {
        headers: { Authorization: "Bearer sam" },
      }),
    );
    return result.json();
  };
  const initialized = await owner.initializeRuntime("walks", upgrade, "host");
  expect(JSON.parse(initialized)).toMatchObject({
    name: upgraded,
    path: "/initialize",
    authorization: "Bearer runtime-credential",
  });
  expect((await owner.current("walks")).route).toEqual(live);
  expect(await staff()).toMatchObject({ name: "runtime-production-walks" });
  await expect(
    owner.activate("walks", { ...upgrade, expectedReady: previewReady }, "host"),
  ).rejects.toMatchObject({ status: 502 });
  expect((await owner.current("walks")).route).toEqual(live);
  const next = await owner.activate("walks", upgrade, "host");
  expect(next).toMatchObject({
    deployment: 2,
    buildId: first.id,
    runtime: upgraded,
    runtimeAttempt: upgrade.attempt,
  });
  expect(next.site).not.toBe(live.site);
  expect(await staff()).toMatchObject({ name: upgraded });
  const pending = new Set([live.runtime, upgraded]);
  const context = createExecutionContext();
  control.scheduled(createScheduledController(), bindings(config, pending), context);
  await waitOnExecutionContext(context);
  expect([...pending]).toEqual([live.runtime]);
});

it("keeps the selected Runtime through a site rollback and rejects a delayed upgrade", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  await owner.activate("walks", plan, "host");
  await owner.activate("walks", upgrade, "host");
  const delayed = { ...upgrade, attempt: crypto.randomUUID(), deployment: 2 };
  const publisher = client("pat");
  const publish = (buildId: string, deployment: number) =>
    publisher.activate(
      "walks",
      { ...plan, attempt: crypto.randomUUID(), buildId, deployment },
      "host",
    );
  expect((await publish(second.id, 2)).runtime).toBe(upgraded);
  const rollback = await publish(first.id, 3);
  expect(rollback).toMatchObject({
    deployment: 4,
    runtime: upgraded,
    runtimeAttempt: upgrade.attempt,
    previousBuildId: second.id,
  });
  await expect(owner.activate("walks", delayed, "host")).rejects.toMatchObject({ status: 409 });
  expect((await owner.current("walks")).route).toEqual(rollback);
  const next = await owner.activate("walks", { ...delayed, deployment: 4 }, "host");
  expect(next).toMatchObject({ buildId: first.id, previousBuildId: second.id });
});

it("cannot switch to a staged Runtime after a site release wins the route write", async () => {
  await owner.upload("walks", first);
  await owner.upload("walks", second);
  await owner.activate("walks", plan, "host");
  const checking = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const slow = createControl("https://control", "lee", (request) =>
    control.fetch(request, {
      ...bindings(config),
      PRODUCTION_SITES: {
        get() {
          const staged = sites(target.hostname, productionReady).get();
          return {
            ...staged,
            async fetch(probe: Request) {
              checking.resolve();
              await resume.promise;
              return staged.fetch(probe);
            },
          };
        },
      },
    }),
  );
  const pending = slow.activate("walks", upgrade, "host");
  await checking.promise;
  const winner = await owner.activate(
    "walks",
    {
      ...plan,
      deployment: 1,
      attempt: crypto.randomUUID(),
      buildId: second.id,
    },
    "host",
  );
  resume.resolve();
  await expect(pending).rejects.toMatchObject({ status: 409 });
  expect((await owner.current("walks")).route).toEqual(winner);
});

it("authenticates staff separately and selects the Runtime and its private credential", async () => {
  const staff = (path: string, token: string) =>
    send(
      new Request(`https://control/projects/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
  expect((await staff("walks/staff/api/content/config", "jo")).status).toBe(403);
  expect((await staff("walks/staff/initialize", "sam")).status).toBe(403);
  expect((await staff("walks/staff/test-auth-inbox", "sam")).status).toBe(403);
  expect((await staff("walks/staff/test-auth-inbox", "lee")).status).toBe(200);
  const inbox = await staff("walks/staff/api/content/config", "sam");
  expect(await inbox.json()).toMatchObject({
    path: "/api/content/config",
    environment: "production",
    authorization: "Bearer runtime-credential",
    permissions: expect.stringContaining('"content.edit","content.publish"'),
  });
  const other = await staff("other/staff/api/content/config", "kim");
  expect(await other.json()).toMatchObject({
    environment: "preview",
    authorization: "Bearer other-credential",
  });
});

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

it("limits bootstrap to the owner and keeps management paths off the trusted Runtime connection", async () => {
  const ownerEmail = { email: "lee@example.com" };
  for (const actor of ["sam", "alex", "kim"]) {
    expect((await post("bootstrap", { Authorization: "Bearer " + actor }, ownerEmail)).status).toBe(
      403,
    );
  }
  expect((await post("bootstrap", { Origin: "https://control" }, ownerEmail)).status).toBe(403);
  for (const headers of [{ Origin: "https://control" }, { "Sec-Fetch-Site": "same-origin" }]) {
    const result = await post("bootstrap", { Authorization: "Bearer lee", ...headers }, ownerEmail);
    expect(result.status).toBe(401);
  }
  for (const path of ["team", "session", "private", "invitations"]) {
    const result = await send(
      new Request(staffBase + path, { headers: { Authorization: "Bearer lee" } }),
    );
    expect(result.status).toBe(403);
  }
});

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

async function inviteEditor() {
  const admin = await accept(
    await post("bootstrap", { Authorization: "Bearer lee" }, { email: "lee@example.com" }),
    "Lee",
  );
  const reader = await accept(
    await post("invitations", admin.headers, {
      email: "reader@example.com",
      permissions: ["content.edit"],
    }),
    "Guide",
  );
  return { admin, reader };
}

it("requires host approval and the project owner to issue a reset for a shared staff account", async () => {
  const { admin, reader } = await inviteEditor();
  const owner = { Authorization: "Bearer lee" };
  const approval = { "X-Pakshi-Activation": "host" };
  const target = { email: reader.session.email };
  for (const headers of [
    owner,
    { ...owner, "X-Pakshi-Activation": "wrong" },
    { ...approval, Authorization: "Bearer sam" },
    admin.headers,
    reader.headers,
  ]) {
    expect((await post("password-resets", headers, target)).status).toBe(403);
  }
  const link = await post("password-resets", { ...owner, ...approval }, target);
  expect(link.headers.get("Cache-Control")).toBe("no-store");
  expect(link.ok).toBe(true);
  const { token } = await link.json<{ token: string }>();
  const browser = { Origin: "https://control" };
  const change = { ...target, password: "a different password" };
  const reset = await post("password-resets/complete", browser, { ...change, token });
  expect(reset.status).toBe(204);
  expect(reset.headers.has("Set-Cookie")).toBe(false);
  const inbox = (headers: HeadersInit) =>
    send(new Request(staffBase + "api/content/config", { headers }));
  expect((await inbox(reader.headers)).status).toBe(401);
  expect((await inbox(admin.headers)).status).toBe(200);
  expect(await (await post("session", browser, change)).json()).toEqual(reader.session);
});

it("uses current project grants and sends only verified staff details to the Runtime", async () => {
  const { admin, reader } = await inviteEditor();
  expect(admin.session.available).toContainEqual({
    id: "kennel.manage",
    label: "Manage the kennel",
  });
  const headers = {
    ...reader.headers,
    "X-Pakshi-Staff": admin.session.id,
    "X-Pakshi-Permissions": '["orders.manage"]',
  };
  const inbox = () => new Request(staffBase + "api/content/config?q=hill", { headers });
  expect(await (await send(inbox())).json()).toMatchObject({
    path: "/api/content/config",
    search: "?q=hill",
    authorization: "Bearer runtime-credential",
    staff: reader.session.id,
    permissions: '["content.edit"]',
    cookie: null,
  });
  expect((await post("orders/list", headers, {})).status).toBe(403);
  expect(
    (
      await send(
        new Request("https://control/projects/other/staff/api/content/config", { headers }),
      )
    ).status,
  ).toBe(401);
  const preview = {
    ...config,
    projects: config.projects.map((p) => ({
      ...p,
      environment: "preview" as const,
      expiresAt: 4102444800000,
    })),
  };
  expect((await send(inbox(), preview)).status).toBe(401);
  const removal = await send(
    new Request(staffBase + "team/" + reader.session.id, {
      headers: { ...admin.headers, "Content-Type": "application/json" },
      method: "DELETE",
    }),
  );
  expect(removal.ok).toBe(true);
  expect((await send(inbox())).status).toBe(401);
});

it("keeps new grants off requests to older Runtimes", async () => {
  const { admin } = await inviteEditor();
  expect(admin.session.permissions).toContain("orders.manage");
  const inbox = await send(new Request(staffBase + "commerce", { headers: admin.headers }));
  expect(await inbox.json()).toMatchObject({ permissions: '["commerce.manage"]' });
});

it("requires a staff session for shop access even when the operator owns the project", async () => {
  const { admin, reader } = await inviteEditor();
  const overview = (headers: HeadersInit) => send(new Request(staffBase + "commerce", { headers }));
  const refund = { checkoutId: "checkout-1", amount: 500, idempotencyKey: "return-1" };
  for (const headers of [
    { Authorization: "Bearer lee" },
    { Authorization: "Bearer sam" },
    {
      ...reader.headers,
      "X-Pakshi-Staff": admin.session.id,
      "X-Pakshi-Permissions": '["commerce.manage","orders.manage","payments.refund"]',
    },
  ]) {
    expect((await overview(headers)).status).toBe(403);
    expect((await post("orders/list", headers, {})).status).toBe(403);
  }
  expect(await (await overview(admin.headers)).json()).toMatchObject({
    staff: admin.session.id,
    permissions: '["commerce.manage"]',
  });
  // The Runtime refuses this one, because an operator never holds the module's permission.
  const forwarded = await post("api/payments/refund", { Authorization: "Bearer lee" }, refund);
  expect((await forwarded.json<{ permissions: string }>()).permissions).not.toContain("payments");
});

it("forwards only the current member's order grants for the requested operation", async () => {
  const { admin, reader } = await inviteEditor();
  const grant = (permissions: string[]) =>
    send(
      new Request(staffBase + "team/" + reader.session.id, {
        method: "PUT",
        headers: { ...admin.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ permissions }),
      }),
    );
  const lookup = { orderId: "ord_0123456789abcdef0123456789abcdef" };
  const get = () => post("orders/get", reader.headers, lookup);
  const issueLink = () => post("orders/issue-link", reader.headers, lookup);
  expect((await grant(["orders.manage", "commerce.manage"])).ok).toBe(true);
  expect(await (await get()).json()).toMatchObject({ permissions: '["orders.manage"]' });
  expect(await (await issueLink()).json()).toMatchObject({
    staff: reader.session.id,
    permissions: '["orders.manage"]',
  });
  expect((await grant(["orders.read"])).ok).toBe(true);
  expect(await (await get()).json()).toMatchObject({ permissions: '["orders.read"]' });
  expect((await issueLink()).status).toBe(403);
  expect((await grant(["commerce.manage"])).ok).toBe(true);
  expect((await get()).status).toBe(403);
});

it("passes a module's raw requests on with only the member's own grants", async () => {
  const { reader } = await inviteEditor();
  const search = "?receipt=first&question=..";
  const path = "api/forms/attachment" + search;
  const headers = { ...reader.headers, "X-Pakshi-Permissions": '["forms.inbox.read"]' };
  // The Runtime knows what each module declares, so it makes the decision.
  const download = await send(new Request(staffBase + path, { headers }));
  expect(await download.json()).toMatchObject({
    path: "/api/forms/attachment",
    search,
    environment: "production",
    authorization: "Bearer runtime-credential",
    staff: reader.session.id,
    permissions: '["content.edit"]',
    cookie: null,
  });
  expect(
    (await send(new Request("https://control/projects/other/staff/" + path, { headers }))).status,
  ).toBe(401);
  expect((await send(new Request(staffBase + path))).status).toBe(401);
  const upload = { method: "POST", body: Uint8Array.of(1) };
  const foreign = { ...headers, Origin: "https://walks.example.com" };
  expect((await send(new Request(staffBase + path, { ...upload, headers: foreign }))).status).toBe(
    403,
  );
  expect((await send(new Request(staffBase + path, { ...upload, headers }))).status).toBe(200);
});

it("gives a module the headers of a raw request, but none that carry authority", async () => {
  const { reader } = await inviteEditor();
  const headers = {
    ...reader.headers,
    Range: "bytes=0-99",
    "If-None-Match": '"v1"',
    "X-Upload-Offset": "4096",
    Origin: new URL(staffBase).origin,
    "Sec-Fetch-Site": "same-origin",
    "X-Pakshi-Owner": "1",
    "X-Pakshi-Release": "forged",
  };
  const sent = { method: "POST", headers, body: Uint8Array.of(1) };
  const response = await send(new Request(staffBase + "api/maps/tiles", sent));
  const { headers: received } = await response.json<{ headers: Record<string, string> }>();
  expect(received).toMatchObject({
    range: "bytes=0-99",
    "if-none-match": '"v1"',
    "x-upload-offset": "4096",
    authorization: "Bearer runtime-credential",
    "x-pakshi-staff": reader.session.id,
  });
  // The Runtime takes a browser's headers as a sign that the operator did not send the request.
  for (const name of ["cookie", "origin", "sec-fetch-site", "x-pakshi-owner", "x-pakshi-release"])
    expect(received).not.toHaveProperty(name);
});

it("serves Studio under the staff prefix and stops serving expired previews", async () => {
  expect((await send(new Request("https://alias/projects/walks/staff/studio/"))).status).toBe(403);
  const page = await send(new Request(staffBase + "studio/"));
  expect(page.headers.get("Content-Type")).toContain("text/html");
  const expired = {
    ...config,
    projects: config.projects.map((p) =>
      p.environment === "preview" ? { ...p, expiresAt: 1 } : p,
    ),
  };
  for (const path of ["studio/", "session", "api/content/config"]) {
    const response = await send(
      new Request("https://control/projects/other/staff/" + path),
      expired,
    );
    expect(response.status).toBe(410);
  }
});

it("recovers pending notifications on live sites and leaves expired previews stopped", async () => {
  await owner.upload("walks", first);
  await owner.activate("walks", plan, "host");
  const preview = client("kim");
  const previewPlan = {
    ...plan,
    expectedReady: previewReady,
    hostname: "other.example.com",
    owner: "kim",
    environment: "preview",
  } as const;
  await preview.upload("other", first);
  await preview.activate("other", previewPlan, "host");
  const expired = {
    ...config,
    projects: config.projects.map((p) =>
      p.environment === "preview" ? { ...p, expiresAt: 1 } : p,
    ),
  };
  const pending = new Set(["runtime-production-walks", "runtime-preview-other"]);
  const context = createExecutionContext();
  control.scheduled(createScheduledController(), bindings(expired, pending), context);
  await waitOnExecutionContext(context);
  expect([...pending]).toEqual(["runtime-preview-other"]);
  await expect(
    client("kim", expired).activate("other", { ...previewPlan, deployment: 1 }, "host"),
  ).rejects.toMatchObject({ status: 410 });
});

it("checks only the staged Worker and does not publish the readiness value", async () => {
  await owner.upload("walks", first);
  const staged = siteName({ ...plan, project: "walks", deployment: 1 });
  const host = createControl("https://control", "lee", (request) =>
    control.fetch(request, {
      ...bindings(config),
      PRODUCTION_SITES: {
        get(name) {
          return sites(target.hostname, name === staged ? productionReady : previewReady).get();
        },
      },
    }),
  );
  const route = await host.activate("walks", plan, "host");
  expect(route.site).toBe(staged);
  expect((await owner.current("walks")).route).not.toHaveProperty("expectedReady");
});

it.each([
  ["a broken homepage", productionReady, 200, 500],
  ["a different Runtime", previewReady, 200, 200],
  ["a redirect", productionReady, 302, 200],
  ["a failed response", productionReady, 500, 200],
  ["extra bytes", productionReady + "\n", 200, 200],
] as const)(
  "keeps the live site when the candidate has %s",
  async (_reason, body, status, pageStatus) => {
    await owner.upload("walks", first);
    await owner.upload("walks", second);
    const live = await owner.activate("walks", plan, "host");
    const host = createControl("https://control", "lee", (request) =>
      control.fetch(request, {
        ...bindings(config),
        PRODUCTION_SITES: sites(target.hostname, body, status, pageStatus),
      }),
    );
    await expect(
      host.activate(
        "walks",
        {
          ...plan,
          deployment: 1,
          buildId: second.id,
          attempt: crypto.randomUUID(),
        },
        "host",
      ),
    ).rejects.toMatchObject({ status: 502 });
    expect((await owner.current("walks")).route).toEqual(live);
  },
);

it("issues previews only on an active deployment and lets the dispatcher open them", async () => {
  const path = "api/content/preview";
  const decision = { collection: "walks", id: "one", version: "v1", locale: "en" };
  const ownerHeaders = { Authorization: "Bearer lee" };
  expect((await post(path, ownerHeaders, decision)).status).toBe(404);
  await owner.upload("walks", first);
  await owner.activate("walks", plan, "host");
  const admin = await accept(
    await post("bootstrap", ownerHeaders, { email: "lee@example.com" }),
    "Lee",
  );
  const grant = await post(path, admin.headers, decision);
  expect(grant.headers.get("Cache-Control")).toBe("no-store");
  expect(await grant.json()).toMatchObject({
    status: "issued",
    url: "https://walks.example.com/__pakshi/preview",
    token: expect.any(String),
  });
  expect((await env.DRAFT_PREVIEWS.list()).objects).toHaveLength(1);
});

it("answers whether a member may still publish when a job asks across RPC", async () => {
  await owner.upload("walks", first);
  await owner.activate("walks", plan, "host");
  const admin = await accept(
    await post("bootstrap", { Authorization: "Bearer lee" }, { email: "lee@example.com" }),
    "Lee",
  );
  const editor = await accept(
    await post("invitations", admin.headers, {
      email: "editor@example.com",
      permissions: ["content.publish"],
    }),
    "Guide",
  );
  const schedule = await post("api/content/schedule", { Authorization: "Bearer sam" }, {});
  expect(await schedule.json()).toMatchObject({ staff: "operator:sam" });
  const authors = [admin.session.id, editor.session.id, "operator:sam", "operator:jo"];
  async function publish(settings: ControlConfig) {
    const published: string[] = [];
    const services = bindings(settings);
    const body = {
      environment: "runtime-production-walks-" + services.INSTALLATION,
      id: crypto.randomUUID(),
      module: "content",
      name: "publish-scheduled",
      payload: null,
    };
    const batch: MessageBatch<JobMessage> = {
      queue: "jobs",
      messages: [{ id: body.id, timestamp: new Date(), attempts: 1, body, ack() {}, retry() {} }],
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
      ackAll() {},
      retryAll() {},
    };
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
  expect(await publish(config)).toEqual([admin.session.id, editor.session.id, "operator:sam"]);
  const revoke = await send(
    new Request(staffBase + "team/" + editor.session.id, {
      method: "DELETE",
      headers: { ...admin.headers, "Content-Type": "application/json" },
    }),
  );
  expect(revoke.ok).toBe(true);
  expect(
    await publish({ ...config, projects: config.projects.map((p) => ({ ...p, grants: [] })) }),
  ).toEqual([admin.session.id]);
});

it("forwards an upload with the member's own grants and the original multipart boundary", async () => {
  const owner = await accept(
    await post("bootstrap", { Authorization: "Bearer lee" }, { email: "lee@example.com" }),
    "Lee",
  );
  const editor = await accept(
    await post("invitations", owner.headers, {
      email: "editor@example.com",
      permissions: ["content.edit"],
    }),
    "Guide",
  );
  const body = new FormData();
  const image = new File([Uint8Array.of(0, 42, 255)], "harbour.png", { type: "image/png" });
  body.set("original", image);
  body.set("small", image);
  body.set("folder", "Walks");
  body.set("alt", "Île aux Aigrettes");
  const upload = (headers: HeadersInit) =>
    send(new Request(staffBase + "api/media/upload", { method: "POST", headers, body }));
  const forged = await upload({ ...editor.headers, "X-Pakshi-Permissions": '["media.manage"]' });
  expect(await forged.json()).toMatchObject({ permissions: '["content.edit"]' });
  expect((await upload({ ...owner.headers, Origin: "https://walks.example.com" })).status).toBe(
    403,
  );
  const result = await upload({ ...owner.headers, "X-Pakshi-Permissions": '["commerce.manage"]' });
  expect(await result.json()).toEqual({
    original: "harbour.png",
    bytes: [0, 42, 255],
    alt: "Île aux Aigrettes",
    cookie: null,
    permissions: expect.stringContaining('"orders.read"'),
  });
  const file = new Request(staffBase + "api/media/file?id=harbour&size=small", {
    headers: editor.headers,
  });
  const photo = await send(file);
  expect(photo.headers.get("Content-Type")).toBe("image/png");
  expect(photo.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(photo.headers.get("Cache-Control")).toContain("no-store");
  expect(await photo.bytes()).toEqual(Uint8Array.of(0, 42, 255));
  expect((await send(new Request(file.url))).status).toBe(401);
});

it("runs staff operations, schedules and queued jobs on the live release of the right project", async () => {
  const report = build("weekly-report", {
    handlers: [],
    schedules: [{ name: "groups", timezone: "Europe/London", cron: "0 9 * * MON" }],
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

  async function run(project: string, token: string) {
    const response = await route(
      new Request(`https://control/projects/${project}/staff/api/jobs/run`, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "X-Pakshi-Staff": "lee" },
        body: "{}",
      }),
    );
    return response.json();
  }
  expect(await run("walks", "sam")).toMatchObject({
    release: weekly,
    staff: "operator:sam",
    permissions: expect.not.stringContaining("jobs.manage"),
  });
  expect(await run("other", "kim")).toMatchObject({
    name: staged.runtime,
    staff: "operator:kim",
    permissions: expect.stringContaining("jobs.manage"),
  });

  const context = createExecutionContext();
  control.scheduled(createScheduledController(), host, context);
  await waitOnExecutionContext(context);
  expect(output).toEqual([`production ${deployed.site} schedule:groups`]);
  expect(drained).toHaveLength(2);
  expect(drained).toContainEqual({ name: deployed.runtime, id: weekly, deployment: 1 });
  expect(drained).toContainEqual({ name: staged.runtime, id: weekly, deployment: 1 });

  const settled: string[] = [];
  const message = (environment: string, name = "schedule:groups") => ({
    id: environment,
    timestamp: new Date(),
    attempts: 1,
    body: { environment, id: environment, module: "site", name, payload: null },
    ack: () => void settled.push("ack " + environment),
    retry: () => void settled.push("retry " + environment),
  });
  const messages = [
    message("runtime-production-walks-club", "schedule:broken"),
    message("runtime-preview-other-club"),
    message("runtime-preview-removed-club"),
  ];
  const batch: MessageBatch<JobMessage> = {
    queue: "jobs",
    messages,
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    ackAll() {},
    retryAll() {},
  };
  await control.queue(batch, host);
  expect(output.slice(1)).toEqual([`preview ${staged.site} schedule:groups`]);
  // One job that cannot run leaves the others in the batch alone.
  expect(settled.toSorted()).toEqual([
    "ack runtime-preview-other-club",
    "ack runtime-preview-removed-club",
    "retry runtime-production-walks-club",
  ]);
});
