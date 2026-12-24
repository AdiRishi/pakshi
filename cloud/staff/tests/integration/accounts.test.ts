import { createProjects } from "@repo/projects";
import { directory } from "@repo/staff-directory";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import {
  accountAuth,
  authorizeProject,
  cloudError,
  initializeCloud,
  organizations,
  requireAccount,
} from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://control.example.com";
const bindings = { STAFF_DB: env.DB, STAFF_SECRET: crypto.randomUUID(), STAFF_ORIGIN: origin };
const projects = createProjects(env.DB);
const email = "lee@example.com";
const password = "a long enough passphrase";
const project = "weekend-walks";

beforeEach(() => initializeCloud(env.DB));
afterEach(() => vi.useRealTimers());

function api(
  path: string,
  headers: Record<string, string>,
  body?: string,
  method = body ? "POST" : "GET",
) {
  const request = new Request(origin + "/cloud/auth/" + path, {
    headers: { "Content-Type": "application/json", ...headers },
    method,
    body: body ?? null,
  });
  return accountAuth(request, bindings, path === "bootstrap", async () => ({
    modules: [],
    permissions: [],
  })).catch(cloudError);
}

const bearer = (token: string) => ({ Authorization: "Bearer " + token });
const browser = (cookie = "") => ({
  Origin: origin,
  Cookie: cookie,
  "Sec-Fetch-Site": "same-origin",
});
const current = (headers: HeadersInit) => new Request(origin + "/cloud/projects", { headers });
const invite = (address = email) =>
  api("bootstrap", bearer("operator"), JSON.stringify({ email: address }));
const redeem = (token: string) =>
  api("accept", browser(), JSON.stringify({ token, name: "Lee", password }));

async function tokenFrom(response: Response) {
  assert(response.ok);
  return (await response.json<{ token: string }>()).token;
}

async function join(address = email) {
  const registered = await redeem(await tokenFrom(await invite(address)));
  assert(registered.ok);
  const cookie = registered.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
  const headers = browser(cookie);
  const { account } = await requireAccount(current(headers), bindings);
  const [personal] = await organizations(env.DB, account);
  assert(personal);
  return { account, organization: personal.organization, headers };
}

async function joinStudio(account: string, address: string) {
  const staff = directory(env.DB, "production:" + project);
  const issued = await staff.bootstrap(address);
  assert(issued);
  const invitation = await staff.invitation(issued.token);
  assert(invitation);
  assert(await staff.redeem(invitation.id, account));
  return staff;
}

async function start(readOnly = false, target?: string) {
  const response = await api("device", {}, JSON.stringify({ project: target, readOnly }));
  assert(response.ok);
  return response.json<{ code: string; token: string }>();
}

it("replaces an unused invitation and creates exactly one personal organization without a project", async () => {
  const old = await tokenFrom(await invite());
  const fresh = await tokenFrom(await invite(email.toUpperCase()));
  expect((await redeem(old)).status).toBe(410);
  const results = await Promise.all([redeem(fresh), redeem(fresh)]);
  expect(results.map((item) => item.status).sort((a, b) => a - b)).toEqual([200, 410]);
  expect((await invite()).status).toBe(409);
  const signedIn = await api("session", browser(), JSON.stringify({ email, password }));
  const cookie = signedIn.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
  const { account } = await requireAccount(current(browser(cookie)), bindings);
  await initializeCloud(env.DB);
  expect(await organizations(env.DB, account)).toEqual([
    { organization: expect.stringMatching(/^personal-/u), role: "owner", personal: true },
  ]);
  expect(await projects.list(account)).toEqual([]);
  await api("session", browser(cookie), undefined, "DELETE");
  expect((await api("session", browser(cookie))).status).toBe(401);
});

it("requires same-origin browser approval and a different secret in the terminal", async () => {
  const { headers } = await join();
  const { code, token } = await start();
  const approval = JSON.stringify({ code, project: null, organization: null, scopes: [] });
  expect((await api("scopes", bearer(token))).status).toBe(202);
  expect((await api("scopes", bearer(code))).status).toBe(401);
  expect((await api("approve", {}, approval)).status).toBe(403);
  expect(
    (await api("approve", { ...headers, Origin: "https://site.example.com" }, approval)).status,
  ).toBe(403);
  expect((await api("approve", { ...headers, ...bearer(token) }, approval)).status).toBe(401);
  const accepted = await Promise.all([
    api("approve", headers, approval),
    api("approve", headers, approval),
  ]);
  expect(accepted.map((item) => item.status).sort((a, b) => a - b)).toEqual([204, 410]);
  expect((await api("scopes", bearer(token))).status).toBe(200);
  expect((await api("session", bearer(token), undefined, "DELETE")).status).toBe(204);
  expect((await api("scopes", bearer(token))).status).toBe(401);
  expect((await api("session", headers)).status).toBe(200);
});

it("enforces a read-only request and the linked project even if the submitted approval changes", async () => {
  const { headers, account, organization } = await join();
  await projects.create({ account, organization, project });
  await projects.create({ account, organization, project: "other" });
  const { code, token } = await start(true, project);
  const review = await api("review", headers, JSON.stringify({ code }));
  expect(await review.json()).toMatchObject({
    choices: [{ project, scopes: ["source.read"] }],
    destinations: [],
  });
  const approve = (target: string, scopes: string[]) =>
    api("approve", headers, JSON.stringify({ code, project: target, organization, scopes }));
  expect((await approve("other", ["source.read"])).status).toBe(403);
  expect((await approve(project, ["publish"])).status).toBe(403);
  expect((await approve(project, ["credentials.manage"])).status).toBe(403);
  expect((await approve(project, ["source.read"])).status).toBe(204);
  const request = current(bearer(token));
  await expect(authorizeProject(request, bindings, project, "source.read")).resolves.toMatchObject({
    actor: { account },
    scopes: ["source.read"],
  });
  await expect(authorizeProject(request, bindings, project, "publish")).rejects.toMatchObject({
    status: 403,
  });
  await expect(authorizeProject(request, bindings, "other", "source.read")).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    requireAccount(request, bindings, "projects.create", organization),
  ).rejects.toMatchObject({ status: 403 });
});

it("intersects a session with live roles and never restores it after removing an external grant", async () => {
  const owner = await join();
  const guest = await join("guest@example.com");
  const { organization, account } = owner;
  const created = await projects.create({ organization, account, project });
  const grant = { account, project, member: guest.account };
  const builder = await projects.grant({ ...grant, revision: created.revision, role: "builder" });
  const { code, token } = await start(false, project);
  const approve = (scopes: string[]) =>
    api("approve", guest.headers, JSON.stringify({ code, project, organization, scopes }));
  expect((await approve(["publish"])).status).toBe(403);
  expect((await approve(["source.read", "source.write"])).status).toBe(204);
  const request = current(bearer(token));
  await expect(authorizeProject(request, bindings, project, "source.write")).resolves.toMatchObject(
    {
      account: guest.account,
    },
  );
  const reader = await projects.grant({ ...grant, revision: builder.revision, role: "reader" });
  await expect(authorizeProject(request, bindings, project, "source.write")).rejects.toMatchObject({
    status: 403,
  });
  expect(await (await api("scopes", bearer(token))).json()).toMatchObject({
    scopes: ["source.read"],
  });
  const publisher = await projects.grant({
    ...grant,
    revision: reader.revision,
    role: "publisher",
  });
  await expect(authorizeProject(request, bindings, project, "publish")).rejects.toMatchObject({
    status: 403,
  });
  const removed = await projects.grant({ ...grant, revision: publisher.revision, role: null });
  await projects.grant({ ...grant, revision: removed.revision, role: "publisher" });
  expect((await api("scopes", bearer(token))).status).toBe(401);
});

it("expires pending codes and approved sessions independently", async () => {
  const { headers } = await join();
  const approval = (code: string) =>
    api(
      "approve",
      headers,
      JSON.stringify({ code, organization: null, project: null, scopes: [] }),
    );
  const expired = await start();
  vi.setSystemTime(Date.now() + 11 * 60_000);
  expect((await approval(expired.code)).status).toBe(410);
  const fresh = await start();
  expect((await approval(fresh.code)).status).toBe(204);
  vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60_000);
  expect((await api("scopes", bearer(fresh.token))).status).toBe(401);
});

it("accepts a CI credential for its own scopes without turning it into an account session", async () => {
  const { account, organization } = await join();
  await projects.create({ account, organization, project });
  const expiresAt = Date.now() + 60_000;
  const { credential, id } = await projects.issueCredential({
    account,
    project,
    scopes: ["source.write"],
    expiresAt,
  });
  const request = current(bearer(credential));
  expect(await (await api("scopes", bearer(credential))).json()).toEqual({
    organization,
    project,
    scopes: ["source.write"],
    expiresAt,
  });
  await expect(requireAccount(request, bindings)).rejects.toMatchObject({ status: 401 });
  await expect(authorizeProject(request, bindings, project, "publish")).rejects.toMatchObject({
    status: 403,
  });
  await expect(authorizeProject(request, bindings, project, "source.write")).resolves.toMatchObject(
    {
      account,
    },
  );
  await projects.revokeCredential({ account, project, id });
  expect((await api("scopes", bearer(credential))).status).toBe(401);
});

it("keeps an owner's approved permissions when a redundant project grant is removed", async () => {
  const { account, organization, headers } = await join();
  const { revision } = await projects.create({ account, organization, project });
  const { code, token } = await start(false, project);
  const approval = await api(
    "approve",
    headers,
    JSON.stringify({
      code,
      project,
      organization,
      scopes: ["manage"],
    }),
  );
  assert(approval.ok);
  await projects.grant({ account, project, revision, member: account, role: null });
  await expect(
    authorizeProject(current(bearer(token)), bindings, project, "manage"),
  ).resolves.toMatchObject({ role: "admin", scopes: ["manage"] });
});

it("requires a new Studio invitation after an outside developer loses staff access", async () => {
  const { organization, account } = await join();
  const jo = await join("jo@example.com");
  let { revision } = await projects.create({ organization, account, project });
  const grant = async (role: "staff" | "reader" | null) => {
    ({ revision } = await projects.grant({
      account,
      project,
      member: jo.account,
      revision,
      role,
    }));
  };
  for (const removed of ["reader", null] as const) {
    await grant("staff");
    const staff = await joinStudio(jo.account, "jo@example.com");
    await grant(removed);
    await grant("staff");
    expect(await staff.session(jo.account)).toBeNull();
  }
});

it("requires new approvals after an administrator is demoted and promoted again", async () => {
  const { organization, account } = await join();
  const jo = await join("jo@example.com");
  await projects.create({ organization, account, project });
  const member = { account, organization, member: jo.account };
  await projects.setMember({ ...member, role: "admin" });
  const staff = await joinStudio(jo.account, "jo@example.com");
  const { code, token } = await start(false, project);
  const approval = JSON.stringify({ code, project, organization, scopes: ["publish"] });
  assert((await api("approve", jo.headers, approval)).ok);
  await projects.setMember({ ...member, role: "member" });
  await projects.setMember({ ...member, role: "admin" });
  expect(await staff.session(jo.account)).toBeNull();
  expect((await api("scopes", bearer(token))).status).toBe(401);
});
