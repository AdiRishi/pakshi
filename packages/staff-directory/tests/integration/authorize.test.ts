import type { Invitation, Session } from "@repo/permissions";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { authorize, canPublish, initializeStaff } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://studio.example.com";
const project = "production:walks";
const preview = "preview:walks";
const modules = ["forms", "content", "media"];
const modulePermissions = [{ id: "kennel.manage", label: "Manage the kennel" }];
const site = async () => ({ modules, permissions: modulePermissions });
const secret = crypto.randomUUID();
const email = "ada@example.com";
const password = "walking on the beach";

beforeEach(() => initializeStaff(env.DB));
afterEach(() => vi.useRealTimers());

function browser(cookie = "", target = project) {
  return (method: string, path: string, body?: string, overrides?: HeadersInit) => {
    const headers = new Headers({ origin, cookie, "Content-Type": "application/json" });
    if (overrides) {
      for (const [key, value] of new Headers(overrides)) headers.set(key, value);
    }
    const request = new Request(origin + path, { method, headers, body: body ?? null });
    return authorize(request, { db: env.DB, project: target, secret, site, trusted: false });
  };
}

async function issue(path: "/bootstrap" | "/password-resets", target: string, address: string) {
  const request = new Request(origin + path, {
    method: "POST",
    body: JSON.stringify({ email: address }),
  });
  const result = await authorize(request, {
    db: env.DB,
    project: target,
    secret,
    site,
    trusted: true,
  });
  assert(result instanceof Response);
  return result;
}

function bootstrap(target = project, address = email) {
  return issue("/bootstrap", target, address);
}

function recover(address = email, target = project) {
  return issue("/password-resets", target, address);
}

const replacement = "walking along the river";
const complete = "/password-resets/complete";
function reset(token: string, address = email, target = project) {
  return browser("", target)(
    "POST",
    complete,
    JSON.stringify({ email: address, password: replacement, token }),
  );
}

async function tokenOf(result: Response | Session) {
  assert(result instanceof Response && result.ok);
  return (await result.json<{ token: string }>()).token;
}

function accept(token: string, name = "Ada", target = project) {
  return browser("", target)(
    "POST",
    "/invitations/accept",
    JSON.stringify({ token, name, password }),
  );
}

async function signedIn(result: Response | Session) {
  assert(result instanceof Response && result.ok);
  const cookie = result.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  assert(cookie);
  const session = await result.json<Session>();
  return { session, cookie, send: browser(cookie, session.project) };
}

async function owner() {
  return signedIn(await accept(await tokenOf(await bootstrap())));
}

function invite(send: ReturnType<typeof browser>, email: string, permissions: string[]) {
  return send("POST", "/invitations", JSON.stringify({ email, permissions }));
}

it("rejects an address that cannot sign in before replacing a valid invitation", async () => {
  const token = await tokenOf(await bootstrap());
  const invalid = "françois@example.com";
  expect(await bootstrap(project, invalid)).toMatchObject({ status: 400 });
  const { send } = await signedIn(await accept(token));
  expect(await invite(send, invalid, ["content.edit"])).toMatchObject({ status: 400 });
});

it("replaces a lost bootstrap link, then locks bootstrap permanently when the owner joins", async () => {
  const lost = await tokenOf(await bootstrap());
  const token = await tokenOf(await bootstrap());
  expect(await accept(lost)).toMatchObject({ status: 410 });
  const { session, send } = await signedIn(await accept(token));
  expect(session).toMatchObject({ owner: true, name: "Ada", email, project, modules });
  await initializeStaff(env.DB);
  expect(await bootstrap()).toMatchObject({ status: 409 });
  expect(await accept(token)).toMatchObject({ status: 410 });
  expect(await send("POST", "/bootstrap", JSON.stringify({ email }))).toMatchObject({
    status: 403,
  });
  expect(await send("POST", "/initialize")).toMatchObject({ status: 403 });
  expect(await send("PUT", "/test-auth-inbox")).toMatchObject({ status: 403 });
  expect(await send("GET", "/test-auth-inbox")).toMatchObject({ status: 403 });
});

it("checks the project, existing password and single use of a shared-account invitation", async () => {
  const primary = await owner();
  const token = await tokenOf(await bootstrap(preview));
  expect(await accept(token)).toMatchObject({ status: 410 });
  expect(await browser(primary.cookie, preview)("GET", "/session")).toMatchObject({ status: 401 });
  const takeover = JSON.stringify({ token, name: "Mallory", password: "a different password" });
  expect(await browser("", preview)("POST", "/invitations/accept", takeover)).toMatchObject({
    status: 401,
  });
  const results = await Promise.all([accept(token, "", preview), accept(token, "", preview)]);
  const success = results.find((result) => result instanceof Response && result.ok);
  assert(success);
  expect(results).toContainEqual(expect.objectContaining({ status: 410 }));
  const { session } = await signedIn(success);
  expect(session).toMatchObject({ project: preview, name: "Ada", owner: true });
  expect(session.id).not.toBe(primary.session.id);
  expect(await browser(primary.cookie, preview)("GET", "/content")).toMatchObject({
    id: session.id,
  });
});

it("lets a sole owner reset once, revokes all sessions and preserves both memberships", async () => {
  const primary = await owner();
  const other = await signedIn(await accept(await tokenOf(await bootstrap(preview)), "", preview));
  const token = await tokenOf(await recover(email.toUpperCase()));
  expect(await reset(token, email, preview)).toMatchObject({ status: 410 });
  expect(await primary.send("GET", "/session")).toMatchObject({ status: 200 });
  const attempts = await Promise.all([reset(token), reset(token)]);
  expect(attempts).toContainEqual(expect.objectContaining({ status: 204 }));
  expect(attempts).toContainEqual(expect.objectContaining({ status: 410 }));
  for (const { send } of [primary, other]) {
    expect(await send("GET", "/session")).toMatchObject({ status: 401 });
  }
  expect(await browser()("POST", "/session", JSON.stringify({ email, password }))).toMatchObject({
    status: 401,
  });
  const login = await signedIn(
    await browser()("POST", "/session", JSON.stringify({ email, password: replacement })),
  );
  expect(login.session).toEqual(primary.session);
  expect(await browser(login.cookie, preview)("GET", "/content")).toMatchObject({
    id: other.session.id,
  });
  expect(await bootstrap()).toMatchObject({ status: 409 });
});

it("requires a current member and invalidates a link when that membership ends", async () => {
  const admin = await owner();
  const address = "sam@example.com";
  const invitation = await tokenOf(await invite(admin.send, address, ["content.edit"]));
  expect(await recover(address)).toMatchObject({ status: 404 });
  const sam = await signedIn(await accept(invitation, "Sam"));
  const token = await tokenOf(await recover(address));
  expect(await reset(token, email)).toMatchObject({ status: 410 });
  expect(await admin.send("DELETE", "/team/" + sam.session.id)).toMatchObject({ status: 204 });
  expect(await recover(address)).toMatchObject({ status: 404 });
  expect(await reset(token, address)).toMatchObject({ status: 410 });
  const rejoin = await tokenOf(await invite(admin.send, address, ["media.manage"]));
  await signedIn(await accept(rejoin, ""));
  expect(await reset(token, address)).toMatchObject({ status: 410 });
});

it("replaces earlier reset links across the account and expires the latest after 30 minutes", async () => {
  await owner();
  await signedIn(await accept(await tokenOf(await bootstrap(preview)), "", preview));
  const older = await tokenOf(await recover());
  const newer = await tokenOf(await recover(email, preview));
  expect(await reset(older)).toMatchObject({ status: 410 });
  vi.setSystemTime(Date.now() + 31 * 60 * 1000);
  expect(await reset(newer, email, preview)).toMatchObject({ status: 410 });
  await signedIn(await browser()("POST", "/session", JSON.stringify({ email, password })));
});

it("keeps reset issuance out of Studio and checks the origin and password before spending a link", async () => {
  const admin = await owner();
  expect(await admin.send("POST", "/password-resets", JSON.stringify({ email }))).toMatchObject({
    status: 403,
  });
  const token = await tokenOf(await recover());
  const body = { token, email, password: replacement };
  const request = browser();
  expect(
    await request("POST", complete, JSON.stringify(body), { origin: "https://site.example.com" }),
  ).toMatchObject({ status: 403 });
  expect(
    await request("POST", complete, JSON.stringify({ ...body, password: "short" })),
  ).toMatchObject({ status: 400 });
  expect(await reset(token)).toMatchObject({ status: 204 });
});

it("grants the permissions the site's modules declare and no others", async () => {
  const { send, session } = await owner();
  expect(session.permissions).toContain("kennel.manage");
  expect(session.modulePermissions).toEqual(modulePermissions);
  const address = "sam@example.com";
  expect(await invite(send, address, ["kennel.burn"])).toMatchObject({ status: 403 });
  const token = await tokenOf(await invite(send, address, ["kennel.manage"]));
  const sam = await signedIn(await accept(token, "Sam"));
  expect(sam.session.permissions).toEqual(["kennel.manage"]);
});

it("blocks missing or foreign origins, non-JSON cookie writes and mixed bearer credentials", async () => {
  const { send, cookie } = await owner();
  const missingOrigin = new Request(origin + "/session", {
    method: "DELETE",
    headers: { cookie, "Content-Type": "application/json" },
  });
  expect(
    await authorize(missingOrigin, { project, secret, site, db: env.DB, trusted: false }),
  ).toMatchObject({ status: 403 });
  expect(
    await send("DELETE", "/session", undefined, { origin: "https://site.example.com" }),
  ).toMatchObject({ status: 403 });
  expect(
    await send("DELETE", "/session", undefined, { "Content-Type": "text/plain" }),
  ).toMatchObject({ status: 415 });
  expect(await send("GET", "/content", undefined, { "Sec-Fetch-Site": "same-site" })).toMatchObject(
    {
      status: 403,
    },
  );
  expect(
    await send("GET", "/content", undefined, { Authorization: "Bearer untrusted" }),
  ).toMatchObject({ status: 401 });
  expect(await send("GET", "/content")).toMatchObject({ owner: true });
});

it("accepts multipart only on the same-origin media upload route", async () => {
  const { send, session } = await owner();
  const multipart = { "Content-Type": "multipart/form-data; boundary=----WebKitFormBoundary0001" };
  expect(await send("POST", "/media", undefined, multipart)).toMatchObject({ id: session.id });
  expect(
    await send("POST", "/media", undefined, { ...multipart, origin: "https://site.example.com" }),
  ).toMatchObject({ status: 403 });
  expect(
    await send("POST", "/media", undefined, { ...multipart, "Sec-Fetch-Site": "same-site" }),
  ).toMatchObject({ status: 403 });
  expect(await send("PUT", "/media/photo", undefined, multipart)).toMatchObject({ status: 415 });
  expect(await send("POST", "/invitations", undefined, multipart)).toMatchObject({ status: 415 });
});

it("expires unused links after 48 hours and lets a manager cancel an invitation sooner", async () => {
  const { send } = await owner();
  const token = await tokenOf(await invite(send, "sam@example.com", ["content.edit"]));
  const team = await send("GET", "/team");
  assert(team instanceof Response);
  const { invitations } = await team.json<{ invitations: Invitation[] }>();
  const [pending] = invitations;
  assert(pending);
  expect(pending).toMatchObject({ email: "sam@example.com", permissions: ["content.edit"] });
  expect(await send("DELETE", "/invitations/" + pending.id)).toMatchObject({ status: 204 });
  expect(await accept(token)).toMatchObject({ status: 410 });
  const second = await tokenOf(await invite(send, "sam@example.com", ["content.edit"]));
  vi.setSystemTime(Date.now() + 48 * 60 * 60 * 1000);
  expect(await accept(second)).toMatchObject({ status: 410 });
});

it("applies grant changes and removal to an active session before the next operation", async () => {
  const { send } = await owner();
  const token = await tokenOf(await invite(send, "sam@example.com", ["content.edit"]));
  const sam = await signedIn(await accept(token, "Sam"));
  expect(await sam.send("GET", "/content")).toMatchObject({ id: sam.session.id });
  expect(await sam.send("POST", "/content/walks/one/publish")).toMatchObject({ status: 403 });
  expect(await sam.send("GET", "/team")).toMatchObject({ status: 403 });
  const path = "/team/" + sam.session.id;
  expect(await send("PUT", path, JSON.stringify({ permissions: ["media.manage"] }))).toMatchObject({
    status: 204,
  });
  expect(await sam.send("GET", "/content")).toMatchObject({ status: 403 });
  expect(await sam.send("PUT", "/media/walk")).toMatchObject({ permissions: ["media.manage"] });
  expect(await sam.send("POST", "/content/walks/one/publish")).toMatchObject({ status: 403 });
  expect(await send("DELETE", path)).toMatchObject({ status: 204 });
  expect(await sam.send("GET", "/session")).toMatchObject({ status: 401 });
  expect(await sam.send("GET", "/media")).toMatchObject({ status: 401 });
});

it("separates editing and publishing and revokes the authority behind a scheduled release", async () => {
  const { send } = await owner();
  const token = await tokenOf(await invite(send, "lou@example.com", ["content.publish"]));
  const lou = await signedIn(await accept(token, "Lou"));
  const actor = lou.session.id;
  const entry = "/content/walks/harbour";
  expect(await lou.send("GET", entry + "?locale=fr")).toMatchObject({ id: lou.session.id });
  expect(await lou.send("POST", "/content/walks")).toMatchObject({ status: 403 });
  expect(await lou.send("POST", entry + "/restore")).toMatchObject({ status: 403 });
  expect(await lou.send("POST", entry + "/schedule")).toMatchObject({ id: lou.session.id });
  expect(await canPublish(env.DB, project, actor)).toBe(true);
  expect(await canPublish(env.DB, preview, actor)).toBe(false);

  const change = JSON.stringify({ permissions: ["content.edit"] });
  expect(await send("PUT", "/team/" + actor, change)).toMatchObject({ status: 204 });
  expect(await canPublish(env.DB, project, actor)).toBe(false);
  expect(await lou.send("POST", entry + "/preview")).toMatchObject({ id: actor });
  expect(await lou.send("POST", entry + "/restore")).toMatchObject({ id: actor });
  expect(await lou.send("POST", entry + "/publish")).toMatchObject({ status: 403 });
  expect(await lou.send("POST", entry + "/withdraw")).toMatchObject({ status: 403 });
  expect(await lou.send("POST", entry + "/cancel")).toMatchObject({ status: 403 });
});

it("limits a team manager to delegated permissions and protects the owner, self and superiors", async () => {
  const ada = await owner();
  const manager = await tokenOf(await invite(ada.send, "ben@example.com", ["team.manage"]));
  const ben = await signedIn(await accept(manager, "Ben"));
  const editor = await tokenOf(await invite(ada.send, "eve@example.com", ["media.manage"]));
  const eve = await signedIn(await accept(editor, "Eve"));
  for (const { session } of [ada, ben, eve]) {
    const path = "/team/" + session.id;
    expect(await ben.send("DELETE", path)).toMatchObject({ status: 403 });
    expect(await ben.send("PUT", path, JSON.stringify({ permissions: [] }))).toMatchObject({
      status: 403,
    });
  }
  expect(await invite(ben.send, "lee@example.com", ["content.publish"])).toMatchObject({
    status: 403,
  });
  const invitee = await tokenOf(await invite(ben.send, "lee@example.com", ["team.manage"]));
  expect(await ada.send("DELETE", "/team/" + ben.session.id)).toMatchObject({ status: 204 });
  expect(await accept(invitee)).toMatchObject({ status: 410 });
});

it("shares the password limit across projects and routes, then allows another attempt", async () => {
  await owner();
  const token = await tokenOf(await bootstrap(preview));
  const wrong = JSON.stringify({ email: email.toUpperCase(), password: "the wrong password" });
  const attempts = await Promise.all(
    Array.from({ length: 6 }, () => browser()("POST", "/session", wrong)),
  );
  const statuses = attempts.map((response) => {
    assert(response instanceof Response);
    return response.status;
  });
  expect(statuses.sort((a, b) => a - b)).toEqual([401, 401, 401, 401, 401, 429]);
  expect(await accept(token, "", preview)).toMatchObject({ status: 429 });
  vi.setSystemTime(Date.now() + 60_000);
  const accepted = await signedIn(await accept(token, "", preview));
  expect(accepted.session.project).toBe(preview);
});

it("allows immediate sign-in after recovering a locked account", async () => {
  await owner();
  const login = (password: string) =>
    browser()("POST", "/session", JSON.stringify({ email, password }));
  await Promise.all(Array.from({ length: 5 }, () => login("the wrong password")));
  expect(await login(password)).toMatchObject({ status: 429 });
  const token = await tokenOf(await recover());
  expect(await reset(token)).toMatchObject({ status: 204 });
  expect(await login(replacement)).toMatchObject({ status: 200 });
});

it("withdraws pending invitations that the issuer can no longer grant", async () => {
  const ada = await owner();
  const token = await tokenOf(
    await invite(ada.send, "ben@example.com", ["team.manage", "content.publish", "media.manage"]),
  );
  const ben = await signedIn(await accept(token, "Ben"));
  const editor = await tokenOf(await invite(ben.send, "eve@example.com", ["media.manage"]));
  const publisher = await tokenOf(await invite(ben.send, "lee@example.com", ["content.publish"]));
  const reduced = JSON.stringify({ permissions: ["team.manage", "media.manage"] });
  expect(await ada.send("PUT", "/team/" + ben.session.id, reduced)).toMatchObject({ status: 204 });
  expect(await accept(publisher)).toMatchObject({ status: 410 });
  const eve = await signedIn(await accept(editor, "Eve"));
  expect(eve.session.permissions).toEqual(["media.manage"]);
});

it("revokes the signed-out browser's cookie without revoking other sessions", async () => {
  const first = await owner();
  const second = await signedIn(
    await browser()("POST", "/session", JSON.stringify({ email, password })),
  );
  expect(await second.send("DELETE", "/session")).toMatchObject({ status: 204 });
  expect(await second.send("GET", "/content")).toMatchObject({ status: 401 });
  expect(await first.send("GET", "/content")).toMatchObject({ id: first.session.id });
});
