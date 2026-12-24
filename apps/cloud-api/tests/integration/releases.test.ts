import { createControl, type ControlConfig } from "@repo/cloud-client";
import { workerName, type Pair } from "@repo/domains";
import type { Session } from "@repo/permissions";
import type { CallSite } from "@repo/site-callbacks/types";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import control from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      RELEASES: R2Bucket;
      STAFF_DB: D1Database;
    }
  }
}

const bytes = (text: string) => new TextEncoder().encode(text);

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
      project: "walks",
      owner: "lee",
      grants: [
        { operator: "alex", role: "builder" },
        { operator: "jo", role: "reader" },
        { operator: "sam", role: "staff" },
        { operator: "pat", role: "publisher" },
      ],
    },
    {
      project: "other",
      owner: "kim",
      grants: [],
    },
  ],
};

interface LiveSite {
  readonly site: CallSite;
}

/** The Workers that one deployment of a project uploads. */
const pair = (deployment: number, project = "walks"): Pair => ({
  buildId: String(deployment % 10).repeat(64),
  deployment,
  site: workerName(project, "site", String(deployment).padStart(12, "0")),
  runtime: workerName(project, "runtime", String(deployment).padStart(12, "0")),
});
/** What a Site Worker answers if its Runtime works. */
const readiness = (project: string, { buildId, runtime }: Pair) =>
  `${buildId}:club-${project}:${runtime}`;

const runtimes = {
  get(name: string) {
    return {
      managedStaff(_live: LiveSite, request: Request) {
        return this.fetch(request);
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
        return Response.json({
          name,
          path,
          search: new URL(request.url).search,
          authorization: request.headers.get("Authorization"),
          cookie: request.headers.get("Cookie"),
          staff: request.headers.get("X-Pakshi-Staff"),
          permissions: request.headers.get("X-Pakshi-Permissions"),
          headers: Object.fromEntries(request.headers),
          body: await request.text(),
        });
      },
    };
  },
};

/** Answers for each uploaded Site Worker. Its number is also that of its deployment and Runtime. */
const sites = {
  get(name: string) {
    return {
      async pakshi(): ReturnType<CallSite> {
        throw new Error("Unexpected call");
      },
      async fetch(request: Request) {
        const [project = "", , deployment] = name.split("-");
        // Nothing about the operator may reach the customer's code.
        if (
          new URL(request.url).host !== project + ".example.com" ||
          [...request.headers].length > 0
        )
          return new Response(null, { status: 403 });
        return new Response(readiness(project, pair(Number(deployment), project)));
      },
    };
  },
};

function bindings(settings: ControlConfig) {
  return {
    INSTALLATION: "club",
    SITE_ADDRESS: "*.example.com",
    CONTROL: settings,
    ACTIVATION_TOKEN: "host",
    RELEASES: env.RELEASES,
    STAFF_DB: env.STAFF_DB,
    STAFF_ORIGIN: "https://control",
    STAFF_SECRET: "test-staff-secret-2df409ba26fd49188c71c55e",
    SITES: sites,
    RUNTIMES: runtimes,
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
  await owner.switchTo("walks", pair(1), "host");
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

it("changes a live site only with the right role and the host's approval", async () => {
  for (const [actor, token] of [
    ["lee", ""],
    ["lee", "wrong"],
    ["alex", "host"],
    ["jo", "host"],
    ["sam", "host"],
    ["kim", "host"],
  ] as const) {
    const caller = client(actor);
    await expect(caller.switchTo("walks", pair(1), token)).rejects.toMatchObject({ status: 403 });
    const reach = { name: pair(1).runtime, path: "/schema/prepare", activationToken: token };
    expect((await caller.runtime("walks", reach, { method: "POST" })).status).toBe(403);
  }
  await expect(client("sam").current("walks")).rejects.toMatchObject({ status: 403 });
  expect((await client("jo").current("walks")).route).toBeNull();
  expect(await client("pat").switchTo("walks", pair(1), "host")).toMatchObject(pair(1));
});

it("lets a deployment reach a Runtime that has no visitors yet, with the Runtime's own token", async () => {
  await owner.switchTo("walks", pair(1), "host");
  const { runtime } = pair(2);
  const reach = { name: runtime, path: "/schema/prepare?rollback", activationToken: "host" };
  const headers = { "X-Pakshi-Version": runtime, "X-Pakshi-Given": "[]" };
  const answer = await owner.runtime("walks", reach, { method: "POST", headers, body: "{}" });
  expect(await answer.json()).toMatchObject({
    name: runtime,
    path: "/schema/prepare",
    search: "?rollback",
    authorization: "Bearer runtime-credential",
    headers: { "x-pakshi-version": runtime, "x-pakshi-given": "[]" },
    body: "{}",
  });
  expect(await (await read("walks", "api/content/config", as("sam"))).json()).toMatchObject({
    name: pair(1).runtime,
  });
});

it("never lets a late deployment replace a newer one, and accepts a repeated switch", async () => {
  const change = (deployment: number) => owner.switchTo("walks", pair(deployment), "host");
  await change(1);
  const live = await change(3);
  expect(await change(3)).toEqual(live);
  await expect(change(2)).rejects.toMatchObject({ status: 409 });
  // Another attempt at the same deployment has other Workers.
  const twin = { ...pair(4), deployment: 3 };
  await expect(owner.switchTo("walks", twin, "host")).rejects.toMatchObject({ status: 409 });
  expect((await owner.current("walks")).route).toEqual(live);
});

it("refuses the Workers of another project, whatever the site says about itself", async () => {
  const own = pair(1);
  const { site, runtime } = pair(1, "other");
  for (const mixed of [
    { ...own, runtime },
    { ...own, site },
    { ...own, site: own.site + "0" },
  ])
    await expect(owner.switchTo("walks", mixed, "host")).rejects.toMatchObject({ status: 403 });
  const reach = { name: runtime, path: "/schema/prepare", activationToken: "host" };
  expect((await owner.runtime("walks", reach, { method: "POST" })).status).toBe(403);
  expect((await owner.current("walks")).route).toBeNull();
});

it.each([
  ["has a broken homepage", readiness("walks", pair(2)), 500],
  ["answers from a different Runtime", readiness("walks", pair(1)), 200],
] as const)("keeps the live site when the new one %s", async (_reason, answer, status) => {
  const live = await owner.switchTo("walks", pair(1), "host");
  const host = createControl("https://control", "lee", (request) =>
    control.fetch(request, {
      ...bindings(config),
      SITES: {
        get: () => ({
          ...sites.get(""),
          fetch: async (input) =>
            new URL(new Request(input).url).pathname === "/"
              ? new Response(null, { status })
              : new Response(answer),
        }),
      },
    }),
  );
  await expect(host.switchTo("walks", pair(2), "host")).rejects.toMatchObject({ status: 503 });
  expect((await owner.current("walks")).route).toEqual(live);
});

it("gives an operator their role's staff permissions, and none of the shop's", async () => {
  await owner.switchTo("walks", pair(1), "host");
  await client("kim").switchTo("other", pair(1, "other"), "host");
  expect((await read("walks", "api/content/config", as("jo"))).status).toBe(403);
  const seen = async (project: string, actor: string) => {
    const response = await read(project, "api/payments/list", as(actor));
    return response.json<{ permissions: string }>();
  };
  const helper = await seen("walks", "sam");
  expect(helper).toMatchObject({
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

it("serves Studio under the staff prefix", async () => {
  const page = await read("walks", "studio/");
  expect(page.headers.get("Content-Type")).toContain("text/html");
});
