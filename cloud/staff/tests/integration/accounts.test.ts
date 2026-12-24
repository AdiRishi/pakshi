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

function cookieFrom(response: Response) {
  assert(response.ok);
  return response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
}

async function join(address = email) {
  const registered = await redeem(await tokenFrom(await invite(address)));
  const headers = browser(cookieFrom(registered));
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

it("redeems an invitation once and gives the account a personal organization", async () => {
  const token = await tokenFrom(await invite());
  expect((await redeem(token)).status).toBe(200);
  expect((await redeem(token)).status).toBe(410);
  expect((await invite()).status).toBe(409);
  const signedIn = await api("session", browser(), JSON.stringify({ email, password }));
  const headers = browser(cookieFrom(signedIn));
  const { account } = await requireAccount(current(headers), bindings);
  await initializeCloud(env.DB);
  expect(await organizations(env.DB, account)).toEqual([
    { organization: expect.stringMatching(/^personal-/u), role: "owner", personal: true },
  ]);
  await api("session", headers, undefined, "DELETE");
  expect((await api("session", headers)).status).toBe(401);
});

it("signs the terminal in once, after approval in a browser on the same origin", async () => {
  const { headers } = await join();
  const { code, token } = await start();
  const approval = JSON.stringify({ code, project: null, organization: null, scopes: [] });
  expect((await api("scopes", bearer(token))).status).toBe(202);
  expect((await api("scopes", bearer(code))).status).toBe(401);
  const foreign = { ...headers, Origin: "https://site.example.com" };
  expect((await api("approve", foreign, approval)).status).toBe(403);
  expect((await api("approve", headers, approval)).status).toBe(204);
  expect((await api("approve", headers, approval)).status).toBe(410);
  expect((await api("scopes", bearer(token))).status).toBe(200);
  await api("session", bearer(token), undefined, "DELETE");
  expect((await api("scopes", bearer(token))).status).toBe(401);
  expect((await api("session", headers)).status).toBe(200);
});

it("holds the terminal to the read-only access and project that it asked for", async () => {
  const { headers, account, organization } = await join();
  await projects.create({ account, organization, project });
  await projects.create({ account, organization, project: "other" });
  const { code, token } = await start(true, project);
  const approve = (target: string, scope: string) =>
    api(
      "approve",
      headers,
      JSON.stringify({ code, project: target, organization, scopes: [scope] }),
    );
  expect((await approve("other", "source.read")).status).toBe(403);
  expect((await approve(project, "publish")).status).toBe(403);
  expect((await approve(project, "source.read")).status).toBe(204);
  const request = current(bearer(token));
  await expect(authorizeProject(request, bindings, project, "source.read")).resolves.toMatchObject({
    scopes: ["source.read"],
  });
  await expect(authorizeProject(request, bindings, project, "publish")).rejects.toMatchObject({
    status: 403,
  });
  await expect(authorizeProject(request, bindings, "other", "source.read")).rejects.toMatchObject({
    status: 403,
  });
});

it("follows the account's current role, and ends the session when a grant is removed", async () => {
  const { organization, account } = await join();
  const guest = await join("guest@example.com");
  let { revision } = await projects.create({ organization, account, project });
  const grant = async (role: "builder" | "reader" | null) => {
    const change = { account, project, member: guest.account, revision, role };
    ({ revision } = await projects.grant(change));
  };
  await grant("builder");
  const { code, token } = await start(false, project);
  const scopes = ["source.read", "source.write"];
  const approval = JSON.stringify({ code, project, organization, scopes });
  expect((await api("approve", guest.headers, approval)).status).toBe(204);
  await grant("reader");
  expect(await (await api("scopes", bearer(token))).json()).toMatchObject({
    scopes: ["source.read"],
  });
  await expect(
    authorizeProject(current(bearer(token)), bindings, project, "source.write"),
  ).rejects.toMatchObject({ status: 403 });
  await grant(null);
  await grant("builder");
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
