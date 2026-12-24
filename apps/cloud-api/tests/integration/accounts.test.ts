import type { ControlConfig, Project } from "@repo/cloud-contract";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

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
        async fetch(request: Request) {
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
        async managedStaff(): Promise<never> {
          throw new Error("No site deployed");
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
    PRODUCTION_WORKFLOW_CODE: env.PRODUCTION_WORKFLOW_CODE,
    PREVIEW_WORKFLOW_CODE: env.PREVIEW_WORKFLOW_CODE,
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

it("requires a host-approved operator for project-free invitations and keeps accounts opt-in", async () => {
  const { send, bindings } = controlWorker();
  const path = "/cloud/auth/bootstrap";
  const body = JSON.stringify({ email: admin });
  bindings.CLOUD_ACCOUNTS = false;
  expect((await send(path, host, body)).status).toBe(404);
  bindings.CLOUD_ACCOUNTS = true;
  expect((await send(path, owner, body)).status).toBe(403);
  expect((await send(path, { ...host, Authorization: "Bearer stranger" }, body)).status).toBe(403);
  expect((await send(path, { ...host, Origin: origin }, body)).status).toBe(401);
  expect((await send(path, host, body)).headers.get("Cache-Control")).toBe("no-store");
  expect((await send("/cloud/projects", owner)).status).toBe(401);
});

it("binds creation to the approved organization, checks reviewed revisions and separates project roles", async () => {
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
  expect(
    (
      await send(
        "/cloud/projects",
        cli,
        JSON.stringify({ project, organization, account: "admin" }),
      )
    ).status,
  ).toBe(400);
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

it("limits issued credentials to the identity's approved project and scopes", async () => {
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
  expect((await issue("staff")).status).toBe(400);
  const denied = await issue("publish");
  expect(denied.status).toBe(403);
  expect(await denied.text()).toContain("publish permission for walks");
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
  await send(
    base + "team/" + id,
    headers,
    JSON.stringify({ permissions: ["workflows.manage", "orders.manage"] }),
    "PUT",
  );
  const grants = async (actor: Record<string, string>) => {
    const listed = await send(base + "api/orders/list", actor, "{}");
    return (await listed.json<{ permissions: string }>()).permissions;
  };
  expect(await grants(cli)).toBe('["workflows.manage"]');
  expect(await grants(other.headers)).toBe('["workflows.manage","orders.manage"]');
  await grant(2, "publisher");
  expect((await send(base + "workflows", other.headers)).status).toBe(403);
  expect((await send(base + "workflows", cli)).status).toBe(403);
  expect((await send(base + "api/content/config", owner)).status).toBe(200);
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
  expect(await seen(await login(headers, organization, ["staff"]))).toMatchObject({
    owner: null,
    permissions: JSON.stringify([...approved, "auth.delete"]),
  });
});

it("keeps organization membership management separate from project administration", async () => {
  const { send, join, login } = controlWorker();
  const { headers, organization } = await join(admin);
  const second = await join(editor);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  const management = await login(headers, organization, ["organizations.manage"]);
  const members = "/cloud/organizations/" + organization + "/members";
  const grants = "/cloud/projects/walks/grants";
  const update = (role: string) =>
    send(members, management, JSON.stringify({ email: editor, role }), "PUT");
  expect((await update("owner")).status).toBe(204);
  const other = await login(second.headers, organization, ["organizations.manage", "manage"]);
  expect(await (await send(members, other)).json()).toEqual([
    { email: admin, role: "owner" },
    { email: editor, role: "owner" },
  ]);
  expect((await update("admin")).status).toBe(204);
  expect((await send(members, other)).status).toBe(403);
  expect(await (await send(grants, other)).json()).toEqual([
    { email: admin, role: "admin", organizationRole: "owner" },
    { email: editor, role: "admin", organizationRole: "admin" },
  ]);
  expect((await send(grants, management)).status).toBe(403);
  expect((await update("member")).status).toBe(204);
  expect((await send(grants, other)).status).toBe(401);
});

it("uses an existing Studio account and revokes its CLI sessions when the password is reset", async () => {
  const { send, bindings, login } = controlWorker();
  const base = "/projects/walks/staff/";
  bindings.CONTROL.projects.push(target);
  bindings.CLOUD_ACCOUNTS = false;
  const invitation = await send(base + "bootstrap", owner, JSON.stringify({ email: admin }));
  const { token } = await invitation.json<{ token: string }>();
  const session = await send(
    base + "invitations/accept",
    { Origin: origin },
    JSON.stringify({ token, name: "Lee", password }),
  );
  const Cookie = session.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
  const headers = { Origin: origin, Cookie };
  bindings.CLOUD_ACCOUNTS = true;
  const initialize = await send("/cloud/auth/bootstrap", host, JSON.stringify({ email: editor }));
  assert(initialize.ok);
  const result = await send("/cloud/organizations", headers);
  const [personal] = await result.json<{ organization: string; personal: boolean }[]>();
  assert(personal?.personal);
  const cli = await login(headers, personal.organization, ["projects.create"], null);
  expect((await send(base + "api/content/config", headers)).status).toBe(200);
  const recovery = await send(base + "password-resets", host, JSON.stringify({ email: admin }));
  const reset = await recovery.json<{ token: string }>();
  const changed = await send(
    base + "password-resets/complete",
    headers,
    JSON.stringify({
      email: admin,
      token: reset.token,
      password: "a different walking trail",
    }),
  );
  expect(changed.status).toBe(204);
  expect((await send("/cloud/auth/scopes", cli)).status).toBe(401);
  expect((await send("/cloud/organizations", headers)).status).toBe(401);
});

it("spends approval on one new project and keeps it after a rejected name", async () => {
  const { send, join, login } = controlWorker();
  const { headers, organization } = await join(admin);
  await send("/cloud/projects", headers, JSON.stringify({ project, organization }));
  const cli = await login(headers, organization, ["projects.create", "publish"], null);
  const create = (name: string) =>
    send("/cloud/projects", cli, JSON.stringify({ project: name, organization }));
  expect((await create(project)).status).toBe(409);
  const attempts = await Promise.all([create("mountain"), create("harbour")]);
  const created = attempts.filter((response) => response.ok);
  expect(created).toHaveLength(1);
  const success = created[0];
  assert(success);
  const result = await success.json<{ project: string }>();
  expect(await (await send("/cloud/auth/scopes", cli)).json()).toMatchObject({
    project: result.project,
    scopes: ["publish"],
  });
});
