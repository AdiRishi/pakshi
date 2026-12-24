import type { ControlConfig, Project } from "@repo/cloud-contract";
import { routeKey, workerName, type Route } from "@repo/domains";
import type { CallSite } from "@repo/site-callbacks/types";
import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it } from "vitest";

import control from "../../src/index.ts";

const origin = "https://control.example.com";
const password = "walking along the river";
const admin = "admin@example.com";
const editor = "editor@example.com";
const project = "walks";
const owner = { Authorization: "Bearer operator" };
const host = { ...owner, "X-Pakshi-Activation": "activation" };
const operator = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("operator"));
const target: Project = {
  project,
  hostname: "walks.example.com",
  environment: "production",
  owner: "host",
  grants: [],
  accessDigest: "a".repeat(64),
};

beforeEach(async () => {
  const { hostname, owner, accessDigest } = target;
  const route = {
    project,
    hostname,
    owner,
    accessDigest,
    activatedBy: owner,
    environment: "production",
    buildId: "b".repeat(64),
    deployment: 1,
    site: workerName("walks", "site", "0".repeat(12)),
    runtime: workerName("walks", "runtime", "0".repeat(12)),
  } satisfies Route;
  await env.RELEASES.put(routeKey(hostname), JSON.stringify(route));
});

function controlWorker() {
  const config: ControlConfig = {
    operators: [{ id: "host", tokenHash: new Uint8Array(operator).toHex() }],
    projects: [],
  };
  const sites = {
    get(): never {
      throw new Error("No site deployed");
    },
  };
  /** What the site's modules declare now. */
  const declared = [
    { id: "booking.manage", label: "Manage bookings" },
    { id: "orders.manage", label: "Manage orders" },
  ];
  const runtime = {
    get() {
      return {
        async managedStaff(_live: { readonly site: CallSite }, request: Request) {
          if (new URL(request.url).pathname === "/modules")
            return Response.json({ modules: ["forms", "booking"], permissions: declared });
          return Response.json({
            id: request.headers.get("X-Pakshi-Staff"),
            email: request.headers.get("X-Pakshi-Email"),
            owner: request.headers.get("X-Pakshi-Owner"),
            permissions: request.headers.get("X-Pakshi-Permissions"),
            cookie: request.headers.get("Cookie"),
          });
        },
        async fetch(): Promise<never> {
          throw new Error("No deployment running");
        },
        async managedWebhook(): Promise<never> {
          throw new Error("No site deployed");
        },
        async managedJob(): Promise<never> {
          throw new Error("No site deployed");
        },
        async drain() {},
      };
    },
  };
  const bindings = {
    INSTALLATION: "club",
    CONTROL: config,
    CLOUD_ACCOUNTS: true,
    ACTIVATION_TOKEN: "activation",
    RELEASES: env.RELEASES,
    DRAFT_PREVIEWS: env.DRAFT_PREVIEWS,
    STAFF_DB: env.STAFF_DB,
    STAFF_ORIGIN: origin,
    STAFF_SECRET: crypto.randomUUID(),
    STAFF_TOKENS: JSON.stringify({ walks: "private" }),
    PRODUCTION_SITES: sites,
    PREVIEW_SITES: sites,
    PRODUCTION_RUNTIMES: runtime,
    PREVIEW_RUNTIMES: runtime,
  };

  function send(
    path: string,
    headers: Record<string, string>,
    body?: string,
    method = body ? "POST" : "GET",
  ) {
    return control.fetch(
      new Request(origin + path, {
        headers: { "Content-Type": "application/json", ...headers },
        method,
        body: body ?? null,
      }),
      bindings,
    );
  }

  async function join(email: string) {
    const invitation = await send("/cloud/auth/bootstrap", host, JSON.stringify({ email }));
    assert(invitation.ok);
    const { token } = await invitation.json<{ token: string }>();
    const response = await send(
      "/cloud/auth/accept",
      { Origin: origin },
      JSON.stringify({ token, password, name: "Guide" }),
    );
    assert(response.ok);
    const Cookie = response.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");
    const headers = { Cookie, Origin: origin };
    const result = await send("/cloud/organizations", headers);
    const [personal] = await result.json<{ organization: string; personal: boolean }[]>();
    assert(personal?.personal);
    return { headers, organization: personal.organization };
  }

  async function login(
    headers: Record<string, string>,
    organization: string,
    scopes: string[],
    selected: string | null = project,
  ) {
    const pending = await send("/cloud/auth/device", {}, "{}");
    const { code, token } = await pending.json<{ code: string; token: string }>();
    const response = await send(
      "/cloud/auth/approve",
      headers,
      JSON.stringify({ code, project: selected, organization, scopes }),
    );
    assert(response.ok);
    return { Authorization: "Bearer " + token };
  }
  return { send, join, login, bindings, declared };
}

it("lets only an operator with the host's approval invite someone to Cloud", async () => {
  const { send, bindings } = controlWorker();
  const path = "/cloud/auth/bootstrap";
  const body = JSON.stringify({ email: admin });
  bindings.CLOUD_ACCOUNTS = false;
  expect((await send(path, host, body)).status).toBe(404);
  bindings.CLOUD_ACCOUNTS = true;
  expect((await send(path, owner, body)).status).toBe(403);
  expect((await send(path, { ...host, Authorization: "Bearer stranger" }, body)).status).toBe(403);
  expect((await send(path, host, body)).status).toBe(200);
});

it("creates a project where the login allows it, and lets only its admins change who has access", async () => {
  const { send, join, login } = controlWorker();
  const { headers, organization } = await join(admin);
  const other = await join(editor);
  const cli = await login(
    headers,
    organization,
    ["projects.create", "manage", "source.read"],
    null,
  );
  const create = (destination: string) =>
    send("/cloud/projects", cli, JSON.stringify({ project, organization: destination }));
  expect((await create(other.organization)).status).toBe(403);
  expect(await (await create(organization)).json()).toEqual({
    project,
    organization,
    revision: 1,
  });
  expect(await (await send("/cloud/auth/scopes", cli)).json()).toMatchObject({
    project,
    scopes: ["manage", "source.read"],
  });
  expect(await (await send("/cloud/projects", other.headers)).json()).toEqual([]);
  const grant = (revision: number, role: string | null) =>
    send(
      "/cloud/projects/walks/grants",
      cli,
      JSON.stringify({ email: editor, role, revision }),
      "PUT",
    );
  expect((await grant(1, "builder")).status).toBe(200);
  expect((await grant(1, null)).status).toBe(409);
  expect(await (await send("/cloud/projects", other.headers)).json()).toEqual([
    { project, organization, revision: 2, role: "builder" },
  ]);
  expect(
    (
      await send(
        "/cloud/projects/walks/grants",
        other.headers,
        JSON.stringify({ email: editor, role: "admin", revision: 2 }),
        "PUT",
      )
    ).status,
  ).toBe(403);
  expect((await grant(2, null)).status).toBe(200);
  expect(await (await send("/cloud/projects", other.headers)).json()).toEqual([]);
});

it("issues a credential for no more than the login may do, until it is revoked", async () => {
  const { send, join, login } = controlWorker();
  const { headers, organization } = await join(admin);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  const cli = await login(headers, organization, ["source.read", "credentials.manage"]);
  const issue = (scope: string, name = project) =>
    send(
      "/cloud/projects/" + name + "/credentials",
      cli,
      JSON.stringify({ scopes: [scope], expiresAt: Date.now() + 60_000 }),
    );
  expect((await issue("source.read", "other")).status).toBe(403);
  expect((await issue("publish")).status).toBe(403);
  const response = await issue("source.read");
  assert(response.ok);
  const { id, credential } = await response.json<{ id: string; credential: string }>();
  const ci = { Authorization: "Bearer " + credential };
  expect(await (await send("/cloud/auth/scopes", ci)).json()).toMatchObject({
    project,
    scopes: ["source.read"],
  });
  expect((await send("/cloud/organizations", ci)).status).toBe(401);
  expect(
    (await send("/cloud/projects/walks/credentials/" + id, cli, undefined, "DELETE")).status,
  ).toBe(204);
  expect((await send("/cloud/auth/scopes", ci)).status).toBe(401);
});

it("requires both a project role and live environment grants before passing a staff ID to the Runtime", async () => {
  const { send, join, login, bindings } = controlWorker();
  const { headers, organization } = await join(admin);
  const other = await join(editor);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  bindings.CONTROL.projects.push(target);
  const base = "/projects/walks/staff/";
  const invite = await send(base + "bootstrap", owner, JSON.stringify({ email: admin }));
  const { token } = await invite.json<{ token: string }>();
  const accepted = await send(
    base + "invitations/accept",
    headers,
    JSON.stringify({ token, name: "", password }),
  );
  assert(accepted.ok);
  const grant = (revision: number, role: string) =>
    send(
      "/cloud/projects/walks/grants",
      headers,
      JSON.stringify({ email: editor, role, revision }),
      "PUT",
    );
  await grant(1, "staff");
  expect((await send(base + "workflows", other.headers)).status).toBe(401);
  const invitation = await send(
    base + "invitations",
    headers,
    JSON.stringify({ email: editor, permissions: ["workflows.manage", "booking.manage"] }),
  );
  const pending = await invitation.json<{ token: string }>();
  const editorSession = await send(
    base + "invitations/accept",
    other.headers,
    JSON.stringify({ token: pending.token, name: "", password }),
  );
  const { id } = await editorSession.json<{ id: string }>();
  const cli = await login(other.headers, organization, ["staff"]);
  for (const actor of [cli, other.headers]) {
    expect(await (await send(base + "api/booking/cancel", actor, "{}")).json()).toEqual({
      id,
      email: editor,
      owner: null,
      permissions: '["workflows.manage","booking.manage"]',
      cookie: null,
    });
  }
  await grant(2, "publisher");
  expect((await send(base + "workflows", other.headers)).status).toBe(403);
  expect((await send(base + "workflows", cli)).status).toBe(403);
});

it("gives an owner's CLI session the permissions they approved, and none that a module adds later", async () => {
  const { send, join, login, bindings, declared } = controlWorker();
  const { headers, organization } = await join(admin);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  bindings.CONTROL.projects.push(target);
  const base = "/projects/walks/staff/";
  const invite = await send(base + "bootstrap", owner, JSON.stringify({ email: admin }));
  const { token } = await invite.json<{ token: string }>();
  const accept = JSON.stringify({ token, name: "", password });
  assert((await send(base + "invitations/accept", headers, accept)).ok);
  const seen = async (actor: Record<string, string>) =>
    (await send(base + "api/booking/list", actor, "{}")).json();
  const approved = ["workflows.manage", "team.manage", "booking.manage", "orders.manage"];
  const cli = await login(headers, organization, ["staff"]);
  const session = { email: admin, owner: null, permissions: JSON.stringify(approved) };
  expect(await seen(cli)).toMatchObject(session);
  declared.push({ id: "auth.delete", label: "Delete accounts" });
  expect(await seen(cli)).toMatchObject(session);
  expect(await seen(headers)).toMatchObject({ email: admin, owner: "1" });
});

it("keeps managing an organization's members separate from administering its projects", async () => {
  const { send, join, login } = controlWorker();
  const { headers, organization } = await join(admin);
  const second = await join(editor);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  const members = "/cloud/organizations/" + organization + "/members";
  const grants = "/cloud/projects/walks/grants";
  const management = await login(headers, organization, ["organizations.manage"]);
  const promote = JSON.stringify({ email: editor, role: "admin" });
  expect((await send(members, management, promote, "PUT")).status).toBe(204);
  expect((await send(grants, management)).status).toBe(403);
  expect((await send(members, second.headers)).status).toBe(403);
  expect(await (await send(grants, second.headers)).json()).toEqual([
    { email: admin, role: "admin", organizationRole: "owner" },
    { email: editor, role: "admin", organizationRole: "admin" },
  ]);
});

it("ends Cloud and terminal sessions when the password is reset", async () => {
  const { send, join, login, bindings } = controlWorker();
  const { headers, organization } = await join(admin);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  bindings.CONTROL.projects.push(target);
  const base = "/projects/walks/staff/";
  const invite = await send(base + "bootstrap", owner, JSON.stringify({ email: admin }));
  const { token } = await invite.json<{ token: string }>();
  const accept = JSON.stringify({ token, name: "", password });
  assert((await send(base + "invitations/accept", headers, accept)).ok);
  const cli = await login(headers, organization, ["manage"]);
  const recovery = await send(base + "password-resets", host, JSON.stringify({ email: admin }));
  const reset = await recovery.json<{ token: string }>();
  const change = { email: admin, token: reset.token, password: "a different walking trail" };
  const changed = await send(
    base + "password-resets/complete",
    { Origin: origin },
    JSON.stringify(change),
  );
  expect(changed.status).toBe(204);
  expect((await send("/cloud/auth/scopes", cli)).status).toBe(401);
  expect((await send("/cloud/organizations", headers)).status).toBe(401);
});
