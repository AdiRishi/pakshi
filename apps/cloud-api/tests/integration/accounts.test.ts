import { routeKey, workerName } from "@repo/domains";
import type { CallSite } from "@repo/site-callbacks/types";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { installed, operator, origin, password, type Headers } from "../cloud.ts";

const admin = "admin@example.com";
const editor = "editor@example.com";
const project = "walks";
const base = "/projects/walks/staff/";

/** An installation where the project has a live site as soon as somebody creates it. */
async function cloud(workers: Parameters<typeof installed>[0] = {}) {
  const route = {
    project,
    buildId: "b".repeat(64),
    deployment: 1,
    site: workerName(project, "site", "0".repeat(12)),
    runtime: workerName(project, "runtime", "0".repeat(12)),
  };
  await env.RELEASES.put(routeKey(project), JSON.stringify(route));
  /** What the site's modules declare now. */
  const declared = [
    { id: "booking.manage", label: "Manage bookings" },
    { id: "orders.manage", label: "Manage orders" },
  ];
  const installation = await installed({
    RUNTIMES: {
      get: () => ({
        async managedStaff(_live: { readonly site: CallSite }, request: Request) {
          if (new URL(request.url).pathname === "/modules")
            return Response.json({ modules: ["forms", "booking"], permissions: declared });
          if (new URL(request.url).pathname === "/api/jobs/health")
            return Response.json([
              { module: "payments", for: "operator", message: "Set STRIPE_KEY." },
            ]);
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
      }),
    },
    ...workers,
  });
  const { send } = installation;

  async function login(
    headers: Headers,
    organization: string,
    scopes: string[],
    selected: string | null = project,
  ) {
    const pending = await send("/cloud/auth/device", {}, {});
    const { code, token } = await pending.json<{ code: string; token: string }>();
    const approval = { code, project: selected, organization, scopes };
    const response = await send("/cloud/auth/approve", headers, approval);
    assert(response.ok);
    return { Authorization: "Bearer " + token };
  }
  return { ...installation, login, declared };
}

it("lets only the operator invite and reset the password of somebody without a project", async () => {
  const { send, join } = await cloud();
  const { headers } = await join(admin);
  for (const [path, email] of [
    ["/cloud/auth/invitations", editor],
    ["/cloud/auth/password-resets", admin],
  ] as const) {
    for (const actor of [headers, { Authorization: "Bearer stranger" }, { Origin: origin }])
      expect((await send(path, actor, { email })).status).toBe(403);
    expect((await send(path, operator, { email })).status).toBe(200);
  }
});

it("creates a project where the login allows it, under a name that isn't reserved", async () => {
  const { send, join, login } = await cloud();
  const { headers, organization } = await join(admin);
  const other = await join(editor);
  const scopes = ["projects.create", "manage", "source.read"];
  const cli = await login(headers, organization, scopes, null);
  const create = (destination: string, name = project) =>
    send("/cloud/projects", cli, { project: name, organization: destination });
  expect((await create(other.organization)).status).toBe(403);
  expect((await create(organization, "login")).status).toBe(409);
  expect(await (await create(organization)).json()).toEqual({
    project,
    organization,
    revision: 1,
    site: "https://walks.example.com",
    studio: origin + "/projects/walks/staff/studio/",
  });
  expect(await (await send("/cloud/auth/scopes", cli)).json()).toMatchObject({
    project,
    scopes: ["manage", "source.read"],
  });
});

it("gives nobody a role by their address alone, not even a guest of another project", async () => {
  const { send, join, create } = await cloud();
  const owner = await join(admin);
  const guest = await join(editor);
  await create(project, owner);
  await create("rides", owner);
  const change = (path: string, role: string | null, actor = owner) =>
    send(
      path,
      actor.headers,
      { email: editor, role, ...(path.includes("grants") && { revision: 1 }) },
      "PUT",
    );
  const members = `/cloud/organizations/${owner.organization}/members`;
  expect((await change("/cloud/projects/rides/grants", "builder")).status).toBe(404);

  // Somebody else's project admin could have made this account and given it its address.
  const invitation = await send("/cloud/projects/rides/invitations", owner.headers, {
    email: editor,
    role: "builder",
  });
  const { token } = await invitation.json<{ token: string }>();
  expect((await send("/cloud/auth/accept", guest.headers, { token })).status).toBe(200);
  expect((await change("/cloud/projects/walks/grants", "admin")).status).toBe(404);
  expect((await change(members, "owner")).status).toBe(404);
  expect(await (await send("/cloud/projects", guest.headers)).json()).toMatchObject([
    { project: "rides", role: "builder", revision: 2 },
  ]);

  const grants = "/cloud/projects/rides/grants";
  const promotion = { email: editor, role: "admin", revision: 2 };
  expect((await send(grants, guest.headers, promotion, "PUT")).status).toBe(403);
  expect((await send(grants, owner.headers, promotion, "PUT")).status).toBe(200);
});

it("ends an invitation that is withdrawn before somebody accepts it", async () => {
  const { send, join, create } = await cloud();
  const owner = await join(admin);
  await create(project, owner);
  const invited = await send("/cloud/projects/walks/invitations", owner.headers, {
    email: editor,
    role: "publisher",
  });
  const { token } = await invited.json<{ token: string }>();
  const removal = { email: editor, role: null, revision: 1 };
  expect((await send("/cloud/projects/walks/grants", owner.headers, removal, "PUT")).status).toBe(
    200,
  );
  const accept = { token, password, name: "Guide" };
  expect((await send("/cloud/auth/accept", { Origin: origin }, accept)).status).toBe(410);
});

it("gives the live build and its health only to a login with the permission for each", async () => {
  const { join, login, create, send } = await cloud();
  const { headers, organization } = await join(admin);
  const other = await join(editor);
  await create(project, { headers, organization });
  await env.RELEASES.put(`projects/walks/builds/${"b".repeat(64)}`, "the live build");
  const read = (detail: string, actor: Headers) => send(`/cloud/projects/walks/${detail}`, actor);
  const source = await login(headers, organization, ["source.read"]);
  const investigator = await login(headers, organization, ["diagnose"]);
  const build = await (await read("build", source)).arrayBuffer();
  expect(new TextDecoder().decode(build)).toBe("the live build");
  expect((await read("build", investigator)).status).toBe(403);
  expect(await (await read("status", investigator)).json()).toEqual({
    problems: [{ module: "payments", for: "operator", message: "Set STRIPE_KEY." }],
    deployment: null,
  });
  expect((await read("status", source)).status).toBe(403);
  expect((await read("build", other.headers)).status).toBe(403);
});

it("passes a deployment on only for somebody who may publish that project, without their login", async () => {
  const received: Request[] = [];
  let deployment: object | null = null;
  const { join, login, create, send } = await cloud({
    DEPLOYMENTS: {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        const request = new Request(input, init);
        if (request.method === "GET") return Response.json(deployment);
        received.push(request);
        return new Response('{"progress":"Uploading the Runtime."}\n');
      },
    },
  });
  const { headers, organization } = await join(admin);
  const other = await join(editor);
  await create("rides", { headers, organization });
  const deploy = (actor: Headers) =>
    send("/cloud/projects/rides/deployments", actor, { command: "rollback" });
  const reader = await login(headers, organization, ["source.read", "diagnose"], "rides");
  for (const actor of [other.headers, reader, { Authorization: "Bearer operator" }])
    expect((await deploy(actor)).ok).toBe(false);
  expect(received).toEqual([]);
  const publisher = await login(headers, organization, ["publish"], "rides");
  expect(await (await deploy(publisher)).text()).toContain("Uploading the Runtime.");
  const [request] = received;
  assert(request);
  expect(request.url).toBe(origin + "/rides/deployments");
  expect(await request.json()).toEqual({ command: "rollback" });
  expect(request.headers.has("Authorization")).toBe(false);

  // Nobody has seen the site yet, but its first deployment can already say how it goes.
  const status = () => send("/cloud/projects/rides/status", reader);
  expect((await status()).status).toBe(409);
  deployment = { command: "deploy", step: "Uploading the Runtime.", endedAt: null };
  expect(await (await status()).json()).toEqual({ problems: [], deployment });
});

it("lets an investigator look at a project, and only its admins change its domains or copy its data", async () => {
  const asked: string[] = [];
  const { join, login, create, send } = await cloud({
    DEPLOYMENTS: {
      async fetch(input: RequestInfo | URL) {
        asked.push(new Request(input).url.slice(origin.length));
        return new Response();
      },
    },
  });
  const { headers, organization } = await join(admin);
  await create(project, { headers, organization });
  const investigator = await login(headers, organization, ["diagnose", "publish"]);
  const manager = await login(headers, organization, ["manage"]);
  const look = ["inspection?reference=pk_1", "domains"];
  const copy = ["backup/tables", "backup/files?prefix=forms", "backup/file?key=forms%2Fa"];
  const read = (path: string, actor: Headers) => send("/cloud/projects/walks/" + path, actor);
  for (const path of copy) expect((await read(path, investigator)).status).toBe(403);
  for (const path of look) expect((await read(path, manager)).status).toBe(403);
  const change = { action: "detach", hostname: "www.club.example" };
  expect((await send("/cloud/projects/walks/domains", investigator, change)).status).toBe(403);
  expect(asked).toEqual([]);
  for (const path of look) await read(path, investigator);
  for (const path of copy) await read(path, manager);
  await send("/cloud/projects/walks/domains", manager, change);
  expect(asked).toEqual([...look, ...copy, "domains"].map((path) => "/walks/" + path));
  // The accounts of all projects are here, so the service is not asked for them.
  expect((await read("backup/staff", investigator)).status).toBe(403);
  expect(await (await read("backup/staff", manager)).json()).toMatchObject([
    { email: admin, owner: true },
  ]);
  // If the project has nobody left, the operator can let go of its domain, and read nothing.
  expect((await send("/cloud/projects/walks/domains", operator, change)).status).toBe(200);
  expect((await read("backup/tables", operator)).status).toBe(403);
});

it("lets an admin delete a project for good, and tells nobody else how far that is", async () => {
  const received: Request[] = [];
  const { join, login, create, send, deployment } = await cloud({
    DEPLOYMENTS: {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        received.push(new Request(input, init));
        return new Response('{"progress":"Taking the site offline."}\n');
      },
    },
  });
  const owner = await join(admin);
  const other = await join(editor);
  await create(project, owner);
  await create("rides", other);
  const destroy = (actor: Headers, name = project) =>
    send(`/cloud/projects/${name}/deletion`, actor, {});
  const publisher = await login(owner.headers, owner.organization, ["publish", "diagnose"]);
  for (const actor of [other.headers, publisher, { Origin: origin }])
    expect((await destroy(actor)).ok).toBe(false);
  expect((await destroy(operator, "rdies")).status).toBe(404);
  expect(received).toEqual([]);

  const cli = await login(owner.headers, owner.organization, ["manage"]);
  expect((await destroy(cli)).ok).toBe(true);
  const [request] = received;
  assert(request);
  expect(request.url).toBe(origin + "/walks/deletion");
  const { by } = await request.json<{ by: string }>();

  // What the release service does next.
  const control = deployment();
  const route = (await control.current(project)).route;
  assert(route);
  await control.closeProject(project, by);
  expect(await env.RELEASES.get(routeKey(project))).toBeNull();
  await expect(control.switchTo(project, route)).rejects.toMatchObject({ status: 409 });
  expect(await (await send("/cloud/projects", owner.headers)).json()).toEqual([]);
  expect((await send(base + "api/jobs/list", owner.headers, {})).ok).toBe(false);
  const stranger = { Authorization: "Bearer stranger" };
  for (const actor of [other.headers, stranger])
    expect((await destroy(actor)).status).toBe((await destroy(actor, "unknown")).status);
  expect((await destroy(cli)).ok).toBe(true);
  expect(received.length).toBe(2);

  await control.finishDeletion(project);
  expect(await (await destroy(cli)).json()).toEqual({ result: { project } });
  expect(received.length).toBe(2);
  // Its secrets come from its name, so not even the same people get that again.
  const again = { project, organization: owner.organization };
  expect((await send("/cloud/projects", owner.headers, again)).status).toBe(409);
  expect(await (await send("/cloud/projects", other.headers)).json()).toMatchObject([
    { project: "rides" },
  ]);
});

it("issues a credential for no more than the login may do, until it is revoked", async () => {
  const { send, join, login, create } = await cloud();
  const owner = await join(admin);
  await create(project, owner);
  const scopes = ["source.read", "credentials.manage"];
  const cli = await login(owner.headers, owner.organization, scopes);
  const issue = (scope: string, name = project) =>
    send("/cloud/projects/" + name + "/credentials", cli, {
      scopes: [scope],
      expiresAt: Date.now() + 60_000,
    });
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

it("passes a Studio member on with only their own permissions, until they lose their role", async () => {
  const { send, accept, join, login, create } = await cloud();
  const owner = await join(admin);
  const other = await join(editor);
  await create(project, owner);
  expect((await send(base + "workflows", other.headers)).status).toBe(403);
  const permissions = ["workflows.manage", "booking.manage"];
  const invitation = await send(base + "invitations", owner.headers, {
    email: editor,
    permissions,
  });
  const headers = await accept(invitation, base + "invitations/accept");
  const session = await send(base + "session", headers);
  const { id } = await session.json<{ id: string }>();
  const cli = await login(headers, owner.organization, ["staff"]);
  const forged = { "X-Pakshi-Owner": "1", "X-Pakshi-Permissions": '["payments.refund"]' };
  for (const actor of [cli, { ...headers, ...forged }]) {
    expect(await (await send(base + "api/booking/cancel", actor, {})).json()).toEqual({
      id,
      email: editor,
      owner: null,
      permissions: JSON.stringify(permissions),
      cookie: null,
    });
  }
  const [{ revision } = { revision: 0 }] = await (
    await send("/cloud/projects", owner.headers)
  ).json<{ revision: number }[]>();
  const change = { email: editor, role: "publisher", revision };
  expect((await send("/cloud/projects/walks/grants", owner.headers, change, "PUT")).ok).toBe(true);
  expect((await send(base + "workflows", headers)).status).toBe(403);
  expect((await send(base + "workflows", cli)).status).toBe(403);
});

it("gives an owner's CLI session the permissions they approved, and none that a module adds later", async () => {
  const { send, join, login, create, declared } = await cloud();
  const { headers, organization } = await join(admin);
  await create(project, { headers, organization });
  const seen = async (actor: Headers) => (await send(base + "api/booking/list", actor, {})).json();
  const approved = ["workflows.manage", "team.manage", "booking.manage", "orders.manage"];
  const cli = await login(headers, organization, ["staff"]);
  const session = { email: admin, owner: null, permissions: JSON.stringify(approved) };
  expect(await seen(cli)).toMatchObject(session);
  declared.push({ id: "auth.delete", label: "Delete accounts" });
  expect(await seen(cli)).toMatchObject(session);
  expect(await seen(headers)).toMatchObject({ email: admin, owner: "1" });
});

it("keeps managing an organization's members separate from administering its projects", async () => {
  const { send, join, login, create } = await cloud();
  const owner = await join(admin);
  const second = await join(editor);
  await create(project, owner);
  const members = "/cloud/organizations/" + owner.organization;
  const grants = "/cloud/projects/walks/grants";
  const management = await login(owner.headers, owner.organization, ["organizations.manage"]);
  const invited = await send(members + "/invitations", management, {
    email: editor,
    role: "member",
  });
  const { token } = await invited.json<{ token: string }>();
  expect((await send("/cloud/auth/accept", second.headers, { token })).status).toBe(200);
  expect(await (await send("/cloud/projects", second.headers)).json()).toEqual([]);
  const promote = { email: editor, role: "admin" };
  expect((await send(members + "/members", management, promote, "PUT")).status).toBe(204);
  expect((await send(grants, management)).status).toBe(403);
  expect((await send(members + "/members", second.headers)).status).toBe(403);
  expect(await (await send(grants, second.headers)).json()).toEqual([
    { email: admin, role: "admin", organizationRole: "owner" },
    { email: editor, role: "admin", organizationRole: "admin" },
  ]);
});

it("ends everything that the old password opened when it is reset", async () => {
  const { send, join, login, create } = await cloud();
  const { headers, organization } = await join(admin);
  await create(project, { headers, organization });
  const cli = await login(headers, organization, ["manage"]);
  const issued = await send("/cloud/projects/walks/credentials", headers, {
    scopes: ["publish"],
    expiresAt: Date.now() + 60_000,
  });
  const { credential } = await issued.json<{ credential: string }>();
  const invited = await send("/cloud/projects/walks/invitations", headers, {
    email: editor,
    role: "admin",
  });
  const { token } = await invited.json<{ token: string }>();
  const recovery = await send("/cloud/auth/password-resets", operator, { email: admin });
  const reset = await recovery.json<{ token: string }>();
  const change = (email: string) =>
    send(
      "/cloud/auth/password",
      { Origin: origin },
      { email, token: reset.token, password: "a different walking trail" },
      "PUT",
    );
  expect((await change(editor)).status).toBe(410);
  expect((await change(admin)).status).toBe(204);
  expect((await change(admin)).status).toBe(410);
  const ci = { Authorization: "Bearer " + credential };
  for (const actor of [cli, ci]) expect((await send("/cloud/auth/scopes", actor)).status).toBe(401);
  expect((await send("/cloud/organizations", headers)).status).toBe(401);
  expect((await send("/cloud/auth/invitation", { Origin: origin }, { token })).status).toBe(410);
});
