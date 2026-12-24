import type { Invitation, Session } from "@repo/permissions";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { authorize, memberAllows, initializeStaff } from "../../src/index.ts";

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
const available = [
  { id: "kennel.manage", label: "Manage the kennel" },
  { id: "content.edit", label: "Edit content" },
  { id: "content.publish", label: "Publish content" },
  { id: "media.manage", label: "Upload and organise images" },
];
const site = async () => ({ modules: ["kennel"], permissions: available });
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

const bootstrap = (target = project) => issue("/bootstrap", target, email);
const recover = (address: string) => issue("/password-resets", project, address);

const replacement = "walking along the river";
const reset = (token: string) =>
  browser()(
    "POST",
    "/password-resets/complete",
    JSON.stringify({ email, password: replacement, token }),
  );
const login = (value: string) =>
  browser()("POST", "/session", JSON.stringify({ email, password: value }));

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

it("lets the operator invite the first owner until they join, and nobody through Studio", async () => {
  const lost = await tokenOf(await bootstrap());
  const token = await tokenOf(await bootstrap());
  expect(await accept(lost)).toMatchObject({ status: 410 });
  const { session, send } = await signedIn(await accept(token));
  expect(session).toMatchObject({ owner: true, name: "Ada", email, project, available });
  await initializeStaff(env.DB);
  expect(await bootstrap()).toMatchObject({ status: 409 });
  expect(await accept(token)).toMatchObject({ status: 410 });
  for (const path of ["/bootstrap", "/password-resets"])
    expect(await send("POST", path, JSON.stringify({ email }))).toMatchObject({ status: 403 });
});

it("gives an existing account a second project only with its password and that project's link", async () => {
  const primary = await owner();
  const token = await tokenOf(await bootstrap(preview));
  expect(await accept(token)).toMatchObject({ status: 410 });
  expect(await browser(primary.cookie, preview)("GET", "/session")).toMatchObject({ status: 401 });
  const takeover = JSON.stringify({ token, name: "Mallory", password: "a different password" });
  expect(await browser("", preview)("POST", "/invitations/accept", takeover)).toMatchObject({
    status: 401,
  });
  const { session } = await signedIn(await accept(token, "", preview));
  expect(session).toMatchObject({ project: preview, name: "Ada", owner: true });
});

it("replaces a password once with the operator's link and revokes every session", async () => {
  const primary = await owner();
  const token = await tokenOf(await recover(email.toUpperCase()));
  expect(await reset(token)).toMatchObject({ status: 204 });
  expect(await reset(token)).toMatchObject({ status: 410 });
  expect(await primary.send("GET", "/session")).toMatchObject({ status: 401 });
  expect(await login(password)).toMatchObject({ status: 401 });
  expect((await signedIn(await login(replacement))).session).toEqual(primary.session);
});

it("blocks foreign origins, non-JSON cookie writes and mixed bearer credentials", async () => {
  const { send, session } = await owner();
  const foreign = { origin: "https://site.example.com" };
  const multipart = { "Content-Type": "multipart/form-data; boundary=----WebKitFormBoundary0001" };
  const config = "/api/content/config";
  for (const [method, path, headers, status] of [
    ["DELETE", "/session", foreign, 403],
    ["DELETE", "/session", { "Content-Type": "text/plain" }, 415],
    ["GET", config, { "Sec-Fetch-Site": "same-site" }, 403],
    ["GET", config, { Authorization: "Bearer untrusted" }, 401],
    ["POST", "/api/media/upload", { ...multipart, ...foreign }, 403],
  ] as const)
    expect(await send(method, path, undefined, headers)).toMatchObject({ status });
  // A module reads its own content types.
  expect(await send("POST", "/api/media/upload", undefined, multipart)).toMatchObject({
    id: session.id,
  });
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

it("grants only what the site's modules declare, and applies each change at once", async () => {
  const { send } = await owner();
  const address = "sam@example.com";
  expect(await invite(send, address, ["kennel.burn"])).toMatchObject({ status: 403 });
  const token = await tokenOf(await invite(send, address, ["kennel.manage", "workflows.manage"]));
  const sam = await signedIn(await accept(token, "Sam"));
  const { id } = sam.session;
  const allows = (where = project) => memberAllows(env.DB, where, id, "kennel.manage");
  expect(await sam.send("GET", "/workflows")).toMatchObject({ id });
  expect(await sam.send("GET", "/team")).toMatchObject({ status: 403 });
  expect(await allows()).toBe(true);
  expect(await allows(preview)).toBe(false);

  const change = JSON.stringify({ permissions: ["content.edit"] });
  expect(await send("PUT", "/team/" + id, change)).toMatchObject({ status: 204 });
  expect(await sam.send("GET", "/workflows")).toMatchObject({ status: 403 });
  expect(await allows()).toBe(false);
  expect(await send("DELETE", "/team/" + id)).toMatchObject({ status: 204 });
  expect(await sam.send("GET", "/session")).toMatchObject({ status: 401 });
});

it("limits a team manager to what they hold and protects the owner, self and superiors", async () => {
  const ada = await owner();
  const join = async (name: string, permissions: string[]) => {
    const invitation = await invite(ada.send, name + "@example.com", permissions);
    return signedIn(await accept(await tokenOf(invitation), name));
  };
  const ben = await join("ben", ["team.manage", "content.publish"]);
  const eve = await join("eve", ["media.manage"]);
  for (const { session } of [ada, ben, eve]) {
    const path = "/team/" + session.id;
    expect(await ben.send("DELETE", path)).toMatchObject({ status: 403 });
    expect(await ben.send("PUT", path, JSON.stringify({ permissions: [] }))).toMatchObject({
      status: 403,
    });
  }
  expect(await invite(ben.send, "lee@example.com", ["media.manage"])).toMatchObject({
    status: 403,
  });
  const publisher = await tokenOf(await invite(ben.send, "lee@example.com", ["content.publish"]));
  const reduced = JSON.stringify({ permissions: ["team.manage"] });
  expect(await ada.send("PUT", "/team/" + ben.session.id, reduced)).toMatchObject({ status: 204 });
  expect(await accept(publisher)).toMatchObject({ status: 410 });
});

it("limits password guesses across projects and routes, then allows another attempt", async () => {
  await owner();
  const token = await tokenOf(await bootstrap(preview));
  for (let guess = 0; guess < 5; guess++)
    expect(await login("the wrong password")).toMatchObject({ status: 401 });
  expect(await login(password)).toMatchObject({ status: 429 });
  expect(await accept(token, "", preview)).toMatchObject({ status: 429 });
  vi.setSystemTime(Date.now() + 60_000);
  await signedIn(await accept(token, "", preview));
});

it("revokes the signed-out browser's cookie without revoking other sessions", async () => {
  const first = await owner();
  const second = await signedIn(await login(password));
  expect(await second.send("DELETE", "/session")).toMatchObject({ status: 204 });
  expect(await second.send("GET", "/api/content/config")).toMatchObject({ status: 401 });
  expect(await first.send("GET", "/api/content/config")).toMatchObject({ id: first.session.id });
});

it("changes a password only with the current one, and ends every other session", async () => {
  const { send } = await owner();
  const phone = await signedIn(await login(password));
  const link = await tokenOf(await recover(email));
  const change = (current: string) =>
    send("PUT", "/password", JSON.stringify({ current, password: replacement }));
  expect(await change("not my password")).toMatchObject({ status: 401 });
  expect(await phone.send("GET", "/session")).toMatchObject({ status: 200 });
  const changed = await change(password);
  assert(changed instanceof Response && changed.ok);
  const cookie = changed.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  expect(await browser(cookie)("GET", "/session")).toMatchObject({ status: 200 });
  expect(await phone.send("GET", "/session")).toMatchObject({ status: 401 });
  // Somebody else may have read the mailbox that holds the link.
  expect(await reset(link)).toMatchObject({ status: 410 });
  expect(await login(password)).toMatchObject({ status: 401 });
  expect(await login(replacement)).toMatchObject({ status: 200 });
});

it("emails a reset link to a member only, and answers a stranger the same", async () => {
  await owner();
  const sent: { to: string; text: string }[] = [];
  const work: Promise<unknown>[] = [];
  const ask = async (address: string, recovery = true) => {
    const response = await authorize(
      new Request(origin + "/password-resets/request", {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, locale: "en" }),
      }),
      {
        db: env.DB,
        project,
        secret,
        site,
        trusted: false,
        recovery: recovery
          ? {
              send: async (message) => void sent.push(message),
              waitUntil: (promise) => void work.push(promise),
            }
          : undefined,
      },
    );
    assert(response instanceof Response);
    await Promise.all(work);
    return { status: response.status, body: await response.text() };
  };
  expect(await ask(email)).toEqual(await ask("stranger@example.com"));
  expect(sent.map(({ to }) => to)).toEqual([email]);
  // Anyone can ask for another link, and that must not cancel the one that is on its way.
  await ask(email);
  const link = new URL(/https:\S+/u.exec(sent[0]?.text ?? "")?.[0] ?? "");
  expect(link.origin).toBe(origin);
  const token = new URLSearchParams(link.hash.slice(1)).get("reset") ?? "";
  expect(await reset(token)).toMatchObject({ status: 204 });
  expect(await login(replacement)).toMatchObject({ status: 200 });

  // Nobody can fill a mailbox, or learn from the limit who has an account.
  await ask("stranger@example.com");
  for (const address of [email, "stranger@example.com"]) {
    expect(await ask(address)).toMatchObject({ status: 204 });
    expect(await ask(address)).toMatchObject({ status: 429 });
  }
  expect(await ask("other@example.com", false)).toMatchObject({ status: 409 });
});

it("lets only the owner hand the Studio over, with their password, and leaves one owner", async () => {
  const { send, session } = await owner();
  const invited = await tokenOf(await invite(send, "guide@example.com", ["content.edit"]));
  const guide = await signedIn(await accept(invited, "Guide"));
  const give = (from: typeof send, to: string, confirmation = password) =>
    from("PUT", `/team/${to}/owner`, JSON.stringify({ password: confirmation }));
  expect(await give(guide.send, guide.session.id)).toMatchObject({ status: 403 });
  expect(await give(send, guide.session.id, "not my password")).toMatchObject({ status: 401 });
  expect(await give(send, crypto.randomUUID())).toMatchObject({ status: 404 });
  expect(await give(send, guide.session.id)).toMatchObject({ status: 204 });

  const team = await guide.send("GET", "/team");
  assert(team instanceof Response);
  const { members } = await team.json<{ members: Session[] }>();
  expect(members.map(({ id, owner }) => ({ id, owner }))).toEqual([
    { id: guide.session.id, owner: true },
    { id: session.id, owner: false },
  ]);
  expect(members[1]?.permissions).toEqual(["team.manage", ...available.map(({ id }) => id)]);
  expect(await give(send, session.id)).toMatchObject({ status: 403 });
  const removal = await guide.send("DELETE", "/team/" + session.id);
  expect(removal).toMatchObject({ status: 204 });
});
