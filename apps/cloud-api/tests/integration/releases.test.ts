import { createControl, type ControlConfig } from "@repo/cloud-client";
import { siteName } from "@repo/domains";
import { releaseRevision } from "@repo/module-plan";
import type { Session } from "@repo/permissions";
import { encodeBuild, sealBuild } from "@repo/release-format";
import type { Callbacks, InvokeJob, JobInvocation, JobRelease } from "@repo/site-callbacks";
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
        deliver(invoke: InvokeJob, input: JobInvocation): Promise<void>;
        publish(actors: string[], allowed: (actor: string) => Promise<boolean>): Promise<string[]>;
      };
    }
  }
}

const bytes = (text: string) => new TextEncoder().encode(text);

function build(version: string, callbacks?: Callbacks) {
  return sealBuild({
    mainModule: "index.js",
    config: {
      ...(callbacks && { callbacks }),
      forms: {
        id: "forms",
        definitions: {
          enquiry: {
            controls: ["integer"],
            required: { places: "integer" },
            initialQuestions: [{ id: "places", label: "Party size", control: "integer" }],
          },
        },
      },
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

function namespace(environment: string, pending = new Set<string>()) {
  return {
    get(name: string) {
      return {
        async fetch(request: Request) {
          const path = new URL(request.url).pathname;
          if (path.includes("/test-payments/"))
            return Response.json({
              url: request.url,
              name,
              origin: request.headers.get("Origin"),
              cookie: request.headers.get("Cookie"),
              authorization: request.headers.get("Authorization"),
              body: await request.text(),
            });
          if (path === "/modules") return Response.json(["forms", "content", "media"]);
          if (path === "/media" && request.method === "POST") {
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
          if (path === "/media/harbour/small") {
            return new Response(Uint8Array.of(0, 42, 255), {
              headers: {
                "Content-Type": "image/png",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store",
              },
            });
          }
          if (path === "/content/walks/one/preview")
            return Response.json({
              token: crypto.randomUUID(),
              expiresAt: Date.now() + 60_000,
              url: "https://walks.example.com/__pakshi/preview",
            });
          return Response.json({
            name,
            environment,
            path,
            search: new URL(request.url).search,
            ...(request.headers.has("X-Pakshi-Schema") && {
              schema: request.headers.get("X-Pakshi-Schema"),
            }),
            authorization: request.headers.get("Authorization"),
            cookie: request.headers.get("Cookie"),
            staff: request.headers.get("X-Pakshi-Staff"),
            permissions: request.headers.get("X-Pakshi-Permissions"),
          });
        },
        async managedRecords() {
          return new Response(null, { status: 404 });
        },
        async managedJobs() {
          return new Response(null, { status: 404 });
        },
        async activateJobs() {},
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
        async staffAction() {
          return { status: "forbidden" } as const;
        },
        async job() {
          throw new Error("Unexpected job");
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
const plan = {
  ...target,
  expectedReady: productionReady,
  attempt: crypto.randomUUID(),
  deployment: 0,
  buildId: first.id,
};

it("requires approval from both the publisher and host to prepare collection changes", async () => {
  const prepare = (actor: string, token: string) =>
    send(
      new Request("https://control/projects/walks/staff/schema/prepare?existing=1", {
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
    search: "?existing=1",
    authorization: "Bearer runtime-credential",
  });
});

it("keeps staff on the active build's collections across a failed release and a rollback", async () => {
  const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
  const calendar = (distance: boolean) => {
    const fields = distance ? { ...walks.fields, km: { type: "number" } as const } : walks.fields;
    const content = {
      id: "content",
      locales: ["en"],
      defaultLocale: "en",
      collections: { walks: { ...walks, fields } },
    } as const;
    return sealBuild({ ...first, config: { content } });
  };
  const original = calendar(false);
  const updated = calendar(true);
  const oldSchema = await hash(JSON.stringify({ content: original.config.content?.collections }));
  const schema = await hash(JSON.stringify({ content: updated.config.content?.collections }));
  const staff = async () => {
    const result = await send(
      new Request("https://control/projects/walks/staff/content", {
        headers: { Authorization: "Bearer sam", "X-Pakshi-Schema": "unsolicited" },
      }),
    );
    return result.json();
  };
  await owner.upload("walks", original);
  await owner.upload("walks", updated);
  await owner.activate("walks", { ...plan, buildId: original.id }, "host");
  const change = { ...plan, deployment: 1, buildId: updated.id, schema };
  await expect(
    owner.activate("walks", { ...change, schema: oldSchema }, "host"),
  ).rejects.toMatchObject({ status: 409 });
  expect(await staff()).not.toHaveProperty("schema");
  const route = await owner.activate("walks", change, "host");
  expect(route.installationBuild).toBe(original.id);
  expect(await staff()).toMatchObject({ schema });
  const rollback = { ...plan, deployment: 2, buildId: original.id };
  await expect(owner.activate("walks", rollback, "host")).rejects.toMatchObject({ status: 409 });
  expect(await staff()).toMatchObject({ schema });
  await owner.activate("walks", { ...rollback, schema: oldSchema }, "host");
  expect(await staff()).toMatchObject({ schema: oldSchema });
});

it("routes a simulated payment to the active project without its Studio credentials", async () => {
  const url = "https://control/projects/walks/staff/test-payments/" + "a".repeat(64);
  const pay = () =>
    send(
      new Request(url, {
        method: "POST",
        headers: {
          Origin: "https://control",
          Cookie: "staff=private",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=pay",
      }),
    );
  expect((await pay()).status).toBe(404);
  await owner.upload("walks", first);
  const route = await owner.activate("walks", plan, "host");
  expect(await (await pay()).json()).toEqual({
    url,
    name: route.runtime,
    origin: "https://control",
    cookie: null,
    authorization: null,
    body: "decision=pay",
  });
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
      new Request("https://control/projects/walks/staff/inbox", {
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
            async fetch(probe) {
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
  expect((await staff("walks/staff/submissions", "jo")).status).toBe(403);
  expect((await staff("walks/staff/initialize", "sam")).status).toBe(403);
  expect((await staff("walks/staff/test-auth-inbox", "sam")).status).toBe(403);
  expect((await staff("walks/staff/test-auth-inbox", "lee")).status).toBe(200);
  const inbox = await staff("walks/staff/submissions", "sam");
  expect(await inbox.json()).toMatchObject({
    path: "/submissions",
    environment: "production",
    authorization: "Bearer runtime-credential",
    permissions: '["inbox.read"]',
  });
  const other = await staff("other/staff/submissions", "kim");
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

async function inviteInboxReader() {
  const admin = await accept(
    await post("bootstrap", { Authorization: "Bearer lee" }, { email: "lee@example.com" }),
    "Lee",
  );
  const reader = await accept(
    await post("invitations", admin.headers, {
      email: "reader@example.com",
      permissions: ["inbox.read"],
    }),
    "Guide",
  );
  return { admin, reader };
}

it("requires host approval and the project owner to issue a reset for a shared staff account", async () => {
  const { admin, reader } = await inviteInboxReader();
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
  const inbox = (headers: HeadersInit) => send(new Request(staffBase + "inbox", { headers }));
  expect((await inbox(reader.headers)).status).toBe(401);
  expect((await inbox(admin.headers)).status).toBe(200);
  expect(await (await post("session", browser, change)).json()).toEqual(reader.session);
});

it("returns only the unread count to a reader on a project with an earlier Runtime", async () => {
  const { reader } = await inviteInboxReader();
  const host = bindings(config);
  const runtimes = host.PRODUCTION_RUNTIMES;
  host.PRODUCTION_RUNTIMES = {
    get(name) {
      const runtime = runtimes.get(name);
      return {
        ...runtime,
        async fetch(request) {
          if (request.headers.get("X-Pakshi-Permissions") !== '["inbox.read"]')
            return runtime.fetch(request);
          const path = new URL(request.url).pathname;
          if (path === "/inbox")
            return Response.json({
              unread: 1,
              items: [{ answers: { email: "visitor@example.com" } }],
            });
          return new Response(null, { status: 403 });
        },
      };
    },
  };
  const result = await control.fetch(
    new Request(staffBase + "inbox/unread", { headers: reader.headers }),
    host,
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ unread: 1 });
});

it("uses current project grants and sends only verified staff details to the Runtime", async () => {
  const { admin, reader } = await inviteInboxReader();
  expect(admin.session.modules).toEqual(["forms", "content", "media"]);
  const headers = {
    ...reader.headers,
    "X-Pakshi-Staff": admin.session.id,
    "X-Pakshi-Permissions": '["inbox.manage"]',
  };
  const inbox = () => new Request(staffBase + "inbox?q=hill", { headers });
  expect(await (await send(inbox())).json()).toMatchObject({
    path: "/inbox",
    search: "?q=hill",
    authorization: "Bearer runtime-credential",
    staff: reader.session.id,
    permissions: '["inbox.read"]',
    cookie: null,
  });
  expect((await post("submissions/first/retry", headers, {})).status).toBe(403);
  expect(
    (await send(new Request("https://control/projects/other/staff/inbox", { headers }))).status,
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
  const { admin } = await inviteInboxReader();
  expect(admin.session.permissions).toContain("inbox.delete");
  const inbox = await send(new Request(staffBase + "inbox", { headers: admin.headers }));
  expect(await inbox.json()).toMatchObject({ permissions: '["inbox.read"]' });
  const schedule = await post("content/walks/one/schedule", { Authorization: "Bearer lee" }, {});
  expect(await schedule.json()).toMatchObject({ permissions: '["content.publish"]' });
});

it("requires a staff session for shop access even when the operator owns the project", async () => {
  const { admin, reader } = await inviteInboxReader();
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
    expect((await post("payments/refund", headers, refund)).status).toBe(403);
  }
  expect(await (await overview(admin.headers)).json()).toMatchObject({
    staff: admin.session.id,
    permissions: '["commerce.manage"]',
  });
  expect(await (await post("payments/refund", admin.headers, refund)).json()).toMatchObject({
    staff: admin.session.id,
    permissions: '["payments.refund"]',
    cookie: null,
  });
});

it("forwards only the current member's order grants for the requested operation", async () => {
  const { admin, reader } = await inviteInboxReader();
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
  expect((await grant(["payments.refund"])).ok).toBe(true);
  expect((await get()).status).toBe(403);
});

it("allows readers to export but requires a separate grant to delete or set retention", async () => {
  const { admin, reader } = await inviteInboxReader();
  const search = "?form=enquiry&status=unread&q=hill";
  const csv = await send(
    new Request(staffBase + "inbox/export" + search, { headers: reader.headers }),
  );
  expect(await csv.json()).toMatchObject({
    path: "/inbox/export",
    search,
    permissions: '["inbox.read"]',
  });
  const update = (permissions: string[]) =>
    send(
      new Request(staffBase + "team/" + reader.session.id, {
        method: "PUT",
        headers: { ...admin.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ permissions }),
      }),
    );
  const operations = [
    ["DELETE", "submissions/first"],
    ["GET", "forms/enquiry/retention"],
    ["PUT", "forms/enquiry/retention"],
  ] as const;
  const request = (method: string, path: string, headers: Record<string, string>) =>
    send(
      new Request(staffBase + path, {
        method,
        headers: { ...headers, "Content-Type": "application/json" },
        body: method === "PUT" ? JSON.stringify({ days: 30 }) : null,
      }),
    );
  expect((await update(["inbox.read", "inbox.manage", "forms.publish"])).ok).toBe(true);
  for (const [method, path] of operations) {
    expect((await request(method, path, reader.headers)).status).toBe(403);
    expect((await request(method, path, { Authorization: "Bearer sam" })).status).toBe(403);
  }
  expect((await update(["inbox.delete"])).ok).toBe(true);
  expect((await request("GET", "inbox/export" + search, reader.headers)).status).toBe(403);
  for (const [method, path] of operations) {
    const response = await request(method, path, reader.headers);
    expect(await response.json()).toMatchObject({
      path: "/" + path,
      permissions: '["inbox.delete"]',
    });
  }
});

it("only forwards attachment downloads for current inbox readers in the same project", async () => {
  const { admin, reader } = await inviteInboxReader();
  const path = "attachments/first?question=..";
  const headers = { ...reader.headers, "X-Pakshi-Permissions": '["inbox.read"]' };
  const download = (base = staffBase) => send(new Request(base + path, { headers }));
  expect(await (await download()).json()).toMatchObject({
    path: "/attachments/first",
    search: "?question=..",
    environment: "production",
    authorization: "Bearer runtime-credential",
    staff: reader.session.id,
    permissions: '["inbox.read"]',
    cookie: null,
  });
  expect((await download("https://control/projects/other/staff/")).status).toBe(401);
  expect((await send(new Request(staffBase + path))).status).toBe(401);
  expect((await post(path, headers, {})).status).toBe(403);
  const change = await send(
    new Request(staffBase + "team/" + reader.session.id, {
      method: "PUT",
      headers: { ...admin.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ permissions: ["inbox.manage", "media.manage", "forms.edit"] }),
    }),
  );
  expect(change.ok).toBe(true);
  expect((await download()).status).toBe(403);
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
  for (const path of ["studio/", "session", "inbox"]) {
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

it("issues previews only to content staff on an active deployment", async () => {
  const path = "content/walks/one/preview";
  const decision = { id: "one", version: "v1", locale: "en" };
  const ownerHeaders = { Authorization: "Bearer lee" };
  expect((await post(path, ownerHeaders, decision)).status).toBe(404);
  await owner.upload("walks", first);
  await owner.activate("walks", plan, "host");
  const admin = await accept(
    await post("bootstrap", ownerHeaders, { email: "lee@example.com" }),
    "Lee",
  );
  const reader = await accept(
    await post("invitations", admin.headers, {
      email: "reader@example.com",
      permissions: ["inbox.read"],
    }),
    "Guide",
  );
  expect((await post(path, reader.headers, decision)).status).toBe(403);
  const grant = await post(path, admin.headers, decision);
  expect(grant.headers.get("Cache-Control")).toBe("no-store");
  expect(await grant.json()).toMatchObject({
    url: "https://walks.example.com/__pakshi/preview",
    token: expect.any(String),
  });
});

it("checks the current publisher grant across the scheduler RPC boundary", async () => {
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
  const schedule = await post("content/walks/one/schedule", { Authorization: "Bearer sam" }, {});
  expect(await schedule.json()).toMatchObject({ staff: "operator:sam" });
  const authors = [admin.session.id, editor.session.id, "operator:sam", "operator:jo"];
  async function publish(settings: ControlConfig) {
    const published: string[] = [];
    const services = bindings(settings);
    const ctx = createExecutionContext();
    control.scheduled(
      createScheduledController(),
      {
        ...services,
        PRODUCTION_RUNTIMES: {
          get(name) {
            return {
              ...services.PRODUCTION_RUNTIMES.get(name),
              async drain(allowed) {
                published.push(...(await env.SCHEDULED.publish(authors, allowed)));
              },
            };
          },
        },
      },
      ctx,
    );
    await waitOnExecutionContext(ctx);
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

it("forwards uploads only with current media access and the original multipart boundary", async () => {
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
    send(new Request(staffBase + "media", { method: "POST", headers, body }));
  expect(
    (await upload({ ...editor.headers, "X-Pakshi-Permissions": '["media.manage"]' })).status,
  ).toBe(403);
  expect((await upload({ ...owner.headers, Origin: "https://walks.example.com" })).status).toBe(
    403,
  );
  const malformed = new Request(staffBase + "media", {
    method: "POST",
    headers: { Authorization: "Bearer lee", "Content-Type": "multipart/form-data" },
    body: "missing-raster-part",
  });
  expect((await send(malformed)).status).toBe(415);
  const result = await upload({ ...owner.headers, "X-Pakshi-Permissions": '["inbox.read"]' });
  expect(await result.json()).toEqual({
    original: "harbour.png",
    bytes: [0, 42, 255],
    alt: "Île aux Aigrettes",
    cookie: null,
    permissions: '["media.manage"]',
  });
  const file = new Request(staffBase + "media/harbour/small", { headers: editor.headers });
  const photo = await send(file);
  expect(photo.headers.get("Content-Type")).toBe("image/png");
  expect(photo.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(photo.headers.get("Cache-Control")).toContain("no-store");
  expect(await photo.bytes()).toEqual(Uint8Array.of(0, 42, 255));
  expect((await send(new Request(file.url))).status).toBe(401);
});

it("dispatches manual runs and scheduled deliveries through the live project's private Worker", async () => {
  const callback = {
    kind: "schedule",
    version: 1,
    name: "groups",
    timezone: "Europe/London",
    cron: "0 9 * * MON",
  } as const;
  const report = build("weekly-report", [callback]);
  const revision = await releaseRevision(report.config);
  const delivery = {
    kind: "schedule",
    name: "groups",
    version: 1,
    timezone: "Europe/London",
    scheduledAt: "2026-03-30T08:00:00.000Z",
    deliveryId: "report",
    attempt: 1,
    manual: true,
  } satisfies JobInvocation;
  const output: string[] = [];
  const installed = new Map<string, JobRelease & { revision: string }>();
  const services = bindings(config);
  function connect(stage: "production" | "preview") {
    const stageSites = stage === "production" ? services.PRODUCTION_SITES : services.PREVIEW_SITES;
    const stageRuntimes =
      stage === "production" ? services.PRODUCTION_RUNTIMES : services.PREVIEW_RUNTIMES;
    return {
      sites: {
        get(name: string) {
          return {
            ...stageSites.get(),
            async job(input: JobInvocation) {
              if (input.kind === "schedule")
                output.push(stage + "/" + name + "/" + (input.manual ? "manual" : "timer"));
            },
          };
        },
      },
      runtimes: {
        get(name: string) {
          return {
            ...stageRuntimes.get(name),
            async activateJobs(revision: string, release: JobRelease) {
              installed.set(name, { ...release, revision });
            },
            async managedJobs(request: Request, release: JobRelease, invoke: InvokeJob) {
              if (request.method === "POST") await env.SCHEDULED.deliver(invoke, delivery);
              return Response.json({
                runtime: name,
                release,
                actor: request.headers.get("X-Pakshi-Staff"),
                grants: request.headers.get("X-Pakshi-Permissions"),
                schema: request.headers.get("X-Pakshi-Schema"),
              });
            },
            async drain(
              allowed: (actor: string) => Promise<boolean>,
              schema: string | undefined,
              release: JobRelease,
              invoke: InvokeJob,
            ) {
              if (!release.preview && schema === revision.id && (await allowed("operator:lee")))
                await env.SCHEDULED.deliver(invoke, { ...delivery, manual: false });
            },
          };
        },
      },
    };
  }
  const production = connect("production");
  const preview = connect("preview");
  const host = {
    ...services,
    PRODUCTION_SITES: production.sites,
    PRODUCTION_RUNTIMES: production.runtimes,
    PREVIEW_SITES: preview.sites,
    PREVIEW_RUNTIMES: preview.runtimes,
  };
  const route = (request: Request) => control.fetch(request, host);
  const live = createControl("https://control", "lee", route);
  const draft = createControl("https://control", "kim", route);
  await live.upload("walks", report);
  await draft.upload("other", report);
  await expect(
    live.activate("walks", { ...plan, buildId: report.id }, "host"),
  ).rejects.toMatchObject({ status: 409 });
  const activate = { ...plan, buildId: report.id, schema: revision.id };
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
  expect(installed.get(deployed.runtime)).toEqual({
    deployment: 1,
    preview: false,
    revision: revision.id,
  });
  expect(installed.get(staged.runtime)).toEqual({
    deployment: 1,
    preview: true,
    revision: revision.id,
  });
  function jobs(project: string, token: string, trigger = false) {
    return route(
      new Request(
        "https://control/projects/" + project + "/staff/jobs" + (trigger ? "/trigger" : ""),
        {
          method: trigger ? "POST" : "GET",
          headers: {
            Authorization: "Bearer " + token,
            "X-Pakshi-Staff": "lee",
            "X-Pakshi-Schema": "invalid",
            "X-Pakshi-Site": deployed.site,
          },
          body: trigger ? JSON.stringify({ name: "groups", key: "once" }) : null,
        },
      ),
    );
  }
  expect((await jobs("walks", "sam", true)).status).toBe(403);
  expect(await (await jobs("walks", "sam")).json()).toMatchObject({
    actor: "operator:sam",
    grants: '["jobs.read"]',
  });
  expect(await (await jobs("other", "kim", true)).json()).toEqual({
    runtime: staged.runtime,
    release: { deployment: 1, preview: true },
    actor: "operator:kim",
    grants: '["jobs.run"]',
    schema: revision.id,
  });
  const context = createExecutionContext();
  control.scheduled(createScheduledController(), host, context);
  await waitOnExecutionContext(context);
  expect(output).toEqual([
    "preview/" + staged.site + "/manual",
    "production/" + deployed.site + "/timer",
  ]);
  await live.upload("walks", first);
  const disabled = await releaseRevision(first.config);
  const rollback = await live.activate(
    "walks",
    {
      ...plan,
      deployment: 1,
      attempt: crypto.randomUUID(),
      schema: disabled.id,
    },
    "host",
  );
  expect(rollback.runtime).toBe(deployed.runtime);
  expect(installed.get(deployed.runtime)).toEqual({
    deployment: 2,
    preview: false,
    revision: disabled.id,
  });
});
