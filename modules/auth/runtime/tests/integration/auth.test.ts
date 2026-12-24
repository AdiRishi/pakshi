import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { initializeSignIn, makeSignIn } from "@repo/sign-in";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { makeAuth, type SignInEmail } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://walks.example";
const email = "adele@walks.example";
const password = "a very long test password";
const replacement = "a different test password";
const minute = 60_000;

type Settings = Parameters<typeof makeAuth>[0];

const settings: Settings = {
  origin,
  db: env.DB,
  secret: crypto.randomUUID(),
  config: { id: "auth" },
  send: async () => {},
  waitUntil: () => {},
};

beforeEach(() => makeAuth(settings).initialize());
afterEach(() => void vi.useRealTimers());

function wait(duration: number) {
  vi.setSystemTime(Date.now() + duration);
}

interface Session {
  user: { id: string; email: string; twoFactorEnabled: boolean };
}

/** A browser that keeps cookies, on its own network address. */
function browser(options: Partial<Settings> = {}, address = "192.0.2.1") {
  const inbox: SignInEmail[] = [];
  let background: Promise<unknown> = Promise.resolve();
  const auth = makeAuth({
    ...settings,
    send: async (message) => void inbox.push(message),
    waitUntil: (work) => void (background = work),
    ...options,
  });
  const host = options.origin ?? origin;
  const jar = new Map<string, string>();
  const cookie = () => Array.from(jar, ([name, value]) => `${name}=${value}`).join("; ");

  async function send(
    path: string,
    body?: Record<string, string | boolean>,
    headers: Record<string, string> = {},
  ) {
    const request = new Request(`${host}/__pakshi/auth${path}`, {
      method: body ? "POST" : "GET",
      headers: { origin: host, cookie: cookie(), "CF-Connecting-IP": address, ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (body && !headers["Content-Type"]) request.headers.set("Content-Type", "application/json");
    const response = await auth.handle(request);
    for (const header of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/u.exec(header) ?? [];
      assert(name !== undefined && value !== undefined);
      if (/max-age=0/iu.test(header)) jar.delete(name);
      else jar.set(name, value);
    }
    return response;
  }

  async function requestCode(to = email) {
    const body = { email: to, type: "sign-in" };
    return emailedCode(await send("/email-otp/send-verification-otp", body));
  }

  async function requestResetCode() {
    const response = await send("/email-otp/request-password-reset", { email });
    await background;
    return emailedCode(response);
  }

  function emailedCode(response: Response) {
    assert.equal(response.status, 200);
    const code = /\d{6}/u.exec(inbox.at(-1)?.text ?? "")?.[0];
    assert(code);
    return code;
  }

  const signInWithCode = (otp: string) => send("/sign-in/email-otp", { email, otp });
  const signInWithPassword = (value = password) =>
    send("/sign-in/email", { email, password: value });
  const currentUser = () => auth.currentUser(cookie());

  async function signIn() {
    const response = await signInWithCode(await requestCode());
    assert.equal(response.status, 200);
    const user = await currentUser();
    assert(user);
    return user;
  }

  async function setPassword(value = password) {
    const otp = await requestResetCode();
    const response = await send("/email-otp/reset-password", { email, otp, password: value });
    assert.equal(response.status, 200);
  }

  async function enroll(proof: { password?: string } = {}) {
    const started = await send("/two-factor/enable", proof);
    assert.equal(started.status, 200);
    const setup = await started.json<{ totpURI: string; backupCodes: string[] }>();
    const secret = new URL(setup.totpURI).searchParams.get("secret");
    const [first, second] = setup.backupCodes;
    assert(secret && first && second);
    const otp = createOTP(base32.decode(secret));
    const confirmed = await send("/two-factor/verify-totp", { code: await otp.totp() });
    assert.equal(confirmed.status, 200);
    return { code: () => otp.totp(), first, second };
  }

  return {
    auth,
    inbox,
    cookie,
    send,
    requestCode,
    requestResetCode,
    signInWithCode,
    signInWithPassword,
    currentUser,
    signIn,
    setPassword,
    enroll,
    session: async () => (await send("/get-session")).json<Session | null>(),
  };
}

it("signs a new visitor in with the emailed code and keeps the same user on return", async () => {
  const visitor = browser();
  const response = await visitor.signInWithCode(await visitor.requestCode());
  const header = response.headers.get("set-cookie");
  expect(header).toMatch(/^__Host-pakshi-site/);
  expect(header).toContain("HttpOnly");
  expect(header).toContain("Secure");
  expect(header).toContain("Path=/");
  expect(header).not.toMatch(/Domain=/iu);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const user = await visitor.currentUser();
  expect(user).toEqual({ id: expect.any(String), email, name: "" });

  await visitor.auth.initialize();
  expect(await browser().signIn()).toEqual(user);
  expect((await visitor.session())?.user).toMatchObject({ id: user?.id, email });
});

it("revokes only the signed-out session, even for a copy of its cookie", async () => {
  const phone = browser();
  const laptop = browser();
  const user = await phone.signIn();
  await laptop.signIn();
  const stolen = phone.cookie();
  expect((await phone.send("/sign-out", {})).status).toBe(200);
  expect(await phone.currentUser()).toBeNull();
  expect(await phone.auth.currentUser(stolen)).toBeNull();
  expect(await laptop.currentUser()).toEqual(user);
});

it("redeems a code once under concurrent attempts", async () => {
  const code = await browser().requestCode();
  const responses = await Promise.all([1, 2, 3].map(() => browser().signInWithCode(code)));
  expect(responses.filter((response) => response.ok)).toHaveLength(1);
  expect((await browser().signInWithCode(code)).status).toBe(400);
});

it("locks a code after three wrong guesses and expires it after five minutes", async () => {
  const visitor = browser();
  const code = await visitor.requestCode();
  const wrong = code === "000000" ? "111111" : "000000";
  for (let guess = 0; guess < 3; guess++) {
    expect((await visitor.signInWithCode(wrong)).status).toBe(400);
  }
  expect((await visitor.signInWithCode(code)).status).toBe(403);
  const fresh = await visitor.requestCode();
  wait(5 * minute + 1000);
  expect((await visitor.signInWithCode(fresh)).status).toBe(400);
  await visitor.signIn();
});

it("reports a failed delivery without provider details and lets the visitor retry", async () => {
  const offline = browser({
    send: async () => {
      throw new Error("private provider details");
    },
  });
  const failed = await offline.send("/email-otp/send-verification-otp", { email, type: "sign-in" });
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("provider");
  await browser().signIn();
});

it("answers a reset request before it looks for the account", async () => {
  await browser().signIn();
  const emailed: string[] = [];
  const work: Promise<unknown>[] = [];
  const visitor = browser({
    waitUntil: (task) => void work.push(task),
    send: async ({ to }) => {
      emailed.push(to);
      throw new Error("The provider is down.");
    },
  });
  for (const [to, expected] of [
    [email, [email]],
    ["stranger@walks.example", []],
  ] as const) {
    const { promise: replied, resolve } = Promise.withResolvers<void>();
    beforeQuery(/site_(?:user|verification)/u, () => replied);
    const response = await visitor.send("/email-otp/request-password-reset", { email: to });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(emailed).toEqual([]);
    resolve();
    await Promise.all(work);
    expect(emailed.splice(0)).toEqual(expected);
  }
});

it("treats wrong reset codes the same whether or not the address has an account", async () => {
  const started = Date.now();
  await browser().signIn();
  async function guess(to: string, address: string) {
    vi.setSystemTime(started);
    const work: Promise<unknown>[] = [];
    const visitor = browser({ waitUntil: (task) => void work.push(task) }, address);
    const reset = (otp: string) =>
      visitor.send("/email-otp/reset-password", { email: to, otp, password });
    const replies: [number, unknown][] = [];
    async function wrong() {
      const response = await reset("not-it");
      replies.push([response.status, await response.json()]);
    }
    await visitor.send("/email-otp/request-password-reset", { email: to });
    await Promise.all(work.splice(0));
    for (let attempt = 0; attempt < 4; attempt++) await wrong();
    await visitor.send("/email-otp/request-password-reset", { email: to });
    await Promise.all(work);
    wait(6 * minute);
    await wrong();
    return replies;
  }
  const known = await guess(email, "198.51.100.1");
  expect(known.map(([status]) => status)).toEqual([400, 400, 400, 403, 400]);
  expect(await guess("stranger@walks.example", "198.51.100.2")).toEqual(known);
});

it("rejects a reset request without an exact email address", async () => {
  const work: Promise<unknown>[] = [];
  const visitor = browser({ waitUntil: (task) => void work.push(task) });
  // A padded address would get its own limit while reaching the same person.
  for (const body of [{}, { email: "walks.example" }, { email: ` ${email}` }]) {
    expect((await visitor.send("/email-otp/request-password-reset", body)).status).toBe(400);
  }
  expect(work).toEqual([]);
});

it("serves none of the code types and password checks that sign-in does not use", async () => {
  const visitor = browser();
  await visitor.signIn();
  visitor.inbox.length = 0;
  for (const type of ["forget-password", "email-verification", "change-email"]) {
    const body = { email, type };
    expect((await visitor.send("/email-otp/send-verification-otp", body)).status).toBe(400);
  }
  expect(visitor.inbox).toEqual([]);
  for (const path of ["/email-otp/verify-email", "/verify-password"]) {
    expect((await visitor.send(path, { email, otp: "123456", password })).status).toBe(404);
  }
});

it("reads the current visitor with one database query", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  expect(await countQueries(visitor.currentUser)).toEqual({ result: user, queries: 1 });
});

it("lets a visitor request a code while someone else floods made-up addresses", async () => {
  const requests = Array.from({ length: 60 }, (_, index) =>
    browser({}, `198.51.100.${index}`).requestCode(`made-up-${index}@walks.example`),
  );
  await Promise.all(requests);
  const flooder = browser();
  const statuses = [];
  for (let index = 0; index < 11; index++) {
    const target = { email: `other-${index}@walks.example`, type: "sign-in" };
    statuses.push((await flooder.send("/email-otp/send-verification-otp", target)).status);
  }
  expect(statuses).toEqual([...Array.from({ length: 10 }, () => 200), 429]);
  await browser({}, "203.0.113.9").signIn();
});

it("limits codes to one recipient across clients, spellings and endpoints", async () => {
  const attempts = await Promise.all(
    [email, "Adele@walks.example", email, "ADELE@WALKS.EXAMPLE", email].map((to, index) => {
      const client = browser({}, `198.51.100.${index}`);
      return index % 2
        ? client.send("/email-otp/request-password-reset", { email: to })
        : client.send("/email-otp/send-verification-otp", { email: to, type: "sign-in" });
    }),
  );
  expect(attempts.filter((response) => response.ok)).toHaveLength(3);
  const refused = attempts.filter((response) => response.status === 429);
  expect(refused).toHaveLength(2);
  expect(Number(refused[0]?.headers.get("X-Retry-After"))).toBeGreaterThan(290);
  wait(5 * minute + 1000);
  await browser().requestCode();
});

it("limits password guesses for one account without blocking email sign-in", async () => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.setPassword();
  for (let guess = 0; guess < 10; guess++) {
    const attacker = browser({}, `198.51.100.${guess}`);
    expect((await attacker.signInWithPassword(replacement)).status).toBe(401);
  }
  expect((await browser({}, "203.0.113.9").signInWithPassword()).status).toBe(429);
  await browser().signIn();
});

it.each([
  ["fr", "Votre code est"],
  ["fr-CA, en;q=0.8", "Votre code est"],
  ["en-GB, fr;q=0.8", "Your verification code is"],
  ["de", "Your verification code is"],
  ["", "Your verification code is"],
])("writes the email for %j with the site's wording or English", async (languages, words) => {
  const visitor = browser({
    config: {
      id: "auth",
      codeEmails: { fr: { subject: "Code {code}", text: "Votre code est {code}. {minutes} min." } },
    },
  });
  const response = await visitor.send(
    "/email-otp/send-verification-otp",
    { email, type: "sign-in" },
    { "Accept-Language": languages },
  );
  expect(response.status).toBe(200);
  expect(visitor.inbox).toMatchObject([
    { to: email, text: expect.stringMatching(new RegExp(`^${words} \\d{6}\\..* ?5 min`, "u")) },
  ]);
});

it("serves the site's own address and its current custom domain, and no other origin", async () => {
  const custom = "https://club.example";
  const request = (host: string, headers: Record<string, string>) =>
    new Request(`${host}/__pakshi/auth/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: "{}",
    });
  const visitor = browser();
  await visitor.signIn();
  const cookie = visitor.cookie();
  const handle = (request: Request) => visitor.auth.handle(request);
  expect((await handle(request(custom, { cookie, origin: custom }))).status).toBe(403);
  expect((await handle(request(origin, { cookie, origin: custom }))).status).toBe(403);
  expect((await handle(request(origin, { cookie }))).status).toBe(403);
  expect(await visitor.currentUser()).not.toBeNull();
  await env.DB.prepare("UPDATE site_auth_origin SET origin=?").bind(custom).run();
  expect((await handle(request(custom, { cookie, origin }))).status).toBe(403);
  expect((await handle(request(custom, { cookie, origin: custom }))).status).toBe(200);
  await env.DB.prepare("UPDATE site_auth_origin SET origin=NULL").run();
  expect((await handle(request(custom, { cookie, origin: custom }))).status).toBe(403);
});

it("creates accounts from emailed codes only", async () => {
  const visitor = browser();
  const account = { email, password, name: "Adele" };
  expect((await visitor.send("/sign-up/email", account)).status).toBe(400);
  expect((await visitor.signInWithPassword()).status).toBe(401);
});

it("selects only this site's cookie when two local ports share a hostname", async () => {
  const one = browser({ origin: "http://localhost:4000" });
  const two = browser({ origin: "http://localhost:4001" });
  await one.signIn();
  expect(await two.auth.currentUser(one.cookie())).toBeNull();
  const user = await two.signIn();
  expect(await two.auth.currentUser(`${one.cookie()}; ${two.cookie()}`)).toEqual(user);
});

it("requires fresh credentials after secret rotation and preserves the visitor's identity", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const code = await visitor.requestCode();
  const rotated = browser({ secret: crypto.randomUUID() });
  expect(await rotated.auth.currentUser(visitor.cookie())).toBeNull();
  expect((await rotated.signInWithCode(code)).status).toBe(400);
  expect(await rotated.signIn()).toEqual(user);
});

it("keeps staff and visitor accounts separate for the same email in one database", async () => {
  await initializeSignIn(env.DB);
  const staff = makeSignIn({ ...settings, secret: crypto.randomUUID() });
  const member = await staff.accept({ email, password: replacement, name: "Adele" });
  assert(member);
  const staffCookie = member.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const visitor = browser();
  const user = await visitor.signIn();
  expect(user.id).not.toBe(member.user.id);
  expect((await visitor.signInWithPassword(replacement)).status).toBe(401);
  expect(await visitor.auth.currentUser(staffCookie)).toBeNull();
  expect(await staff.getSession(new Headers({ cookie: visitor.cookie() }))).toBeNull();
  await visitor.send("/sign-out", {}, { cookie: `${visitor.cookie()}; ${staffCookie}` });
  expect(await staff.getSession(new Headers({ cookie: staffCookie }))).toEqual(member.user);
});

it("keeps codes for one purpose from working for another", async () => {
  const visitor = browser();
  await visitor.signIn();
  const reset = await visitor.requestResetCode();
  expect((await browser().signInWithCode(reset)).status).toBe(400);
  const code = await visitor.requestCode();
  const response = await visitor.send("/email-otp/reset-password", { email, otp: code, password });
  expect(response.status).toBe(400);
});

it("revokes every session when a password is set or changed and accepts only the new one", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.setPassword();
  expect(await visitor.currentUser()).toBeNull();
  await visitor.signInWithPassword();
  await visitor.setPassword(replacement);
  expect(await visitor.currentUser()).toBeNull();
  expect((await visitor.signInWithPassword(password)).status).toBe(401);
  expect((await visitor.signInWithPassword(replacement)).status).toBe(200);
  expect(await visitor.currentUser()).toEqual(user);

  const other = browser();
  await other.signInWithPassword(replacement);
  const change = { currentPassword: replacement, newPassword: password, revokeOtherSessions: true };
  expect((await visitor.send("/change-password", change)).status).toBe(200);
  expect(await visitor.currentUser()).toEqual(user);
  expect(await other.currentUser()).toBeNull();
});

const sessionWrite = /insert into "site_session"/iu;

// Pause at a D1 query so another operation overlaps Better Auth's real flow.
function beforeQuery(pattern: RegExp, overlap: () => Promise<void>) {
  const prepare = env.DB.prepare.bind(env.DB);
  const pause = vi.spyOn(env.DB, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    if (!pattern.test(sql)) return statement;
    pause.mockRestore();
    const bind = statement.bind.bind(statement);
    statement.bind = (...values) => {
      const bound = bind(...values);
      const all = bound.all.bind(bound);
      bound.all = async () => {
        await overlap();
        return all();
      };
      return bound;
    };
    return statement;
  });
  onTestFinished(() => pause.mockRestore());
}

async function countQueries<T>(work: () => Promise<T>) {
  const prepare = vi.spyOn(env.DB, "prepare");
  try {
    return { result: await work(), queries: prepare.mock.calls.length };
  } finally {
    prepare.mockRestore();
  }
}

it("rejects a password that a reset replaced while the visitor was signing in", async () => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  const { code } = await visitor.enroll({ password });
  wait(5 * minute);
  const late = browser();
  beforeQuery(sessionWrite, () => browser({}, "203.0.113.9").setPassword(replacement));
  expect((await late.signInWithPassword()).status).toBe(401);
  expect((await late.send("/two-factor/verify-totp", { code: await code() })).status).toBe(401);
  expect(await late.currentUser()).toBeNull();
});

it.each(["emailed code", "password"])(
  "withholds a session from an enrolled visitor until a second factor follows the %s",
  async (method) => {
    const visitor = browser();
    const user = await visitor.signIn();
    await visitor.setPassword();
    await visitor.signInWithPassword();
    const factor = await visitor.enroll({ password });
    const other = browser();
    const first =
      method === "password"
        ? await other.signInWithPassword()
        : await other.signInWithCode(await other.requestCode());
    expect(await first.json()).toEqual({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    expect(await other.currentUser()).toBeNull();
    expect(await other.session()).toBeNull();
    const code = { code: await factor.code(), trustDevice: true };
    expect((await other.send("/two-factor/verify-totp", code)).status).toBe(200);
    expect(await other.currentUser()).toEqual(user);

    await other.send("/sign-out", {});
    expect(await (await other.signInWithPassword()).json()).toMatchObject({
      twoFactorRedirect: true,
    });
    expect(await other.currentUser()).toBeNull();
  },
);

it.each(["emailed code", "password"])(
  "asks for the second factor when enrolment finishes during sign-in with the %s",
  async (method) => {
    const visitor = browser();
    await visitor.signIn();
    await visitor.setPassword();
    await visitor.signInWithPassword();
    const other = browser({}, "203.0.113.9");
    const code = await other.requestCode();
    beforeQuery(sessionWrite, async () => {
      await visitor.enroll({ password });
    });
    const response =
      method === "password" ? await other.signInWithPassword() : await other.signInWithCode(code);
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
    expect(await other.currentUser()).toBeNull();
  },
);

it("spends a backup code once and retires the old codes when they are replaced", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const { first, second } = await visitor.enroll();
  const recover = async (code: string) => {
    const other = browser();
    await other.signInWithCode(await other.requestCode());
    const { status } = await other.send("/two-factor/verify-backup-code", { code });
    return { status, user: await other.currentUser() };
  };
  expect(await recover(first)).toEqual({ status: 200, user });
  expect(await recover(first)).toEqual({ status: 401, user: null });
  const replaced = await visitor.send("/two-factor/generate-backup-codes", {});
  const { backupCodes } = await replaced.json<{ backupCodes: string[] }>();
  wait(5 * minute + 1000);
  expect(await recover(second)).toEqual({ status: 401, user: null });
  expect(await recover(backupCodes[0] ?? "")).toEqual({ status: 200, user });
});

it("ends other sessions when two-step sign-in is turned on or off", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const before = browser();
  await before.signIn();
  const factor = await visitor.enroll();
  expect(await before.currentUser()).toBeNull();
  expect(await visitor.currentUser()).toEqual(user);

  const after = browser({}, "203.0.113.9");
  await after.signInWithCode(await after.requestCode());
  await after.send("/two-factor/verify-totp", { code: await factor.code() });
  expect(await after.currentUser()).toEqual(user);
  expect((await visitor.send("/two-factor/disable", {})).status).toBe(200);
  expect(await after.currentUser()).toBeNull();
  expect(await visitor.currentUser()).toEqual(user);
  expect((await visitor.session())?.user.twoFactorEnabled).toBe(false);
});

it("requires a recent sign-in to change or reveal the second factor", async () => {
  const visitor = browser();
  await visitor.signIn();
  wait(11 * minute);
  expect((await visitor.send("/two-factor/enable", {})).status).toBe(403);
  await visitor.signIn();
  const factor = await visitor.enroll();
  wait(11 * minute);
  for (const path of ["disable", "generate-backup-codes", "get-totp-uri"]) {
    expect((await visitor.send(`/two-factor/${path}`, {})).status).toBe(403);
    wait(minute / 6);
  }
  await visitor.signInWithCode(await visitor.requestCode());
  await visitor.send("/two-factor/verify-totp", { code: await factor.code() });
  expect((await visitor.send("/two-factor/disable", {})).status).toBe(200);
});
