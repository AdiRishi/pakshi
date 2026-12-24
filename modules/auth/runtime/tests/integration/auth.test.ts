import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import emailModule from "@pakshi/email-runtime";
import { defineModule, operation, Users } from "@pakshi/runtime";
import type { AuthOptions, SiteUser } from "@repo/auth-contract/site";
import type { Json } from "@repo/protocol";
import { openRelease, type JobMessage } from "@repo/runtime-context";
import { initializeSignIn, makeSignIn, tables } from "@repo/sign-in";
import { getMigrations } from "better-auth/db/migration";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { afterEach, assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import auth from "../../src/index.ts";
import { secondFactor } from "../../src/sign-in.ts";
import { names } from "../../src/tables.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
    }
  }
}

const origin = "https://walks.example";
const email = "adele@walks.example";
const password = "a very long test password";
const replacement = "a different test password";
const minute = 60_000;
const moduleSecret = crypto.randomUUID();

interface SignInEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

interface Settings extends AuthOptions {
  readonly origin?: string;
  readonly moduleSecret?: string;
  /** Stands in for Cloudflare Email Service. Without it, messages go to `inbox`. */
  readonly send?: (message: SignInEmail) => Promise<void>;
  readonly simulated?: boolean;
  /** Names of the site's own handlers. */
  readonly handlers?: readonly string[];
}

/** Stands in for a module that delivers something to an account. */
const shop = defineModule({
  name: "shop",
  options: Schema.Struct({}),
  needs: [Users],
  make: Effect.fnUntraced(function* () {
    const { exists } = yield* Users;
    return { site: { exists: operation(Schema.String, Schema.Boolean, exists) } };
  }),
});

let opening: Promise<unknown> = Promise.resolve();
/** The addresses that the host lists beside the site's own. */
const addresses = new Set<string>();

/** Opens a release of a site with Auth. Email reads its binding then, so releases open in turn. */
function openSite(
  { origin: siteOrigin = origin, moduleSecret: secret = moduleSecret, ...settings }: Settings,
  inbox: SignInEmail[],
  queued: JobMessage[] = [],
) {
  const {
    simulated = false,
    codeEmails,
    handlers = [],
    send = async (message) => void inbox.push(message),
  } = settings;
  const opened = opening.then(() => {
    const binding = {
      async send({ to, subject, text }: { to: [string]; subject: string; text: string }) {
        await send({ to: to[0], subject, text });
        return { messageId: "1" };
      },
    };
    Object.assign(env, { EMAIL: binding });
    return Effect.runPromise(
      openRelease({
        db: env.DB,
        files: env.FILES,
        limiter: env.LIMITER,
        images: env.IMAGES,
        moduleSecret: secret,
        secrets: { PAKSHI_EMAIL_FROM: "desk@walks.example" },
        queue: {
          send: async (message) => void queued.push(message),
          sendBatch: async (messages) => {
            for (const { body } of messages) queued.push(body);
          },
        },
        environment: {
          id: "walks",
          siteOrigin,
          serves: (address) => Effect.succeed(addresses.has(address)),
          publicUrl: "https://staff.example/",
          mode: simulated ? "simulated" : "live",
          preview: false,
          release: null,
        },
        site: { handlers, schedules: [] },
        modules: [
          {
            module: auth,
            options: codeEmails ? { codeEmails: JSON.parse(JSON.stringify(codeEmails)) } : {},
          },
          { module: emailModule, options: {} },
          { module: shop, options: {} },
        ],
      }),
    );
  });
  opening = opened.catch(() => {});
  return opened;
}

beforeEach(async () => {
  const site = await openSite({}, []);
  await Effect.runPromise(site.prepare({ hides: false }));
});
afterEach(() => void vi.useRealTimers());

function wait(duration: number) {
  vi.setSystemTime(Date.now() + duration);
}

interface Session {
  user: { id: string; email: string; twoFactorEnabled: boolean };
}

/** A browser that keeps cookies, on its own network address. */
function browser(options: Settings = {}, address = "192.0.2.1") {
  const inbox: SignInEmail[] = [];
  const queued: JobMessage[] = [];
  const site = openSite(options, inbox, queued);
  let background: Promise<unknown>[] = [];
  const visit = {
    waitUntil: (work: Promise<unknown>) => void background.push(work),
    callSite: null,
  };
  const settled = async () => {
    await Promise.all(background);
    background = [];
  };
  const handle = async (request: Request) =>
    Effect.runPromise((await site).request("auth", request, visit));
  const userOf = async (cookie: string) => {
    const call = { module: "auth", operation: "currentUser", input: null, credentials: { cookie } };
    const user = await Effect.runPromise((await site).invoke(call, visit));
    // SAFETY: The module encodes the user with the schema this type comes from.
    return user as SiteUser | null;
  };
  async function staff(path: string, input: Json = null) {
    const release = await site;
    const found = release.findStaffOperation(path);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const member = { id: "priya", email: "priya@walks.example", owner: false, permissions: [] };
    return Effect.runPromise(release.runStaff(found.run(input), { ...visit, staff: member }));
  }
  /** Runs the queued jobs and returns the calls that reached the site. */
  async function told() {
    const calls: { handler: string; id: string }[] = [];
    const callSite = async (handler: string, input: Json) => {
      // SAFETY: The Runtime sends this event in the form that `on` reads.
      const { payload } = input as { payload: { id: string } };
      calls.push({ handler, id: payload.id });
      return null;
    };
    const release = await site;
    for (const body of queued.splice(0))
      await Effect.runPromise(
        release.deliver({ body, attempts: 1, dead: false }, { ...visit, callSite }),
      );
    return calls;
  }
  async function tick() {
    const release = await site;
    await Effect.runPromise(release.tick());
    for (const body of queued.splice(0))
      await Effect.runPromise(release.deliver({ body, attempts: 1, dead: false }, visit));
  }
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
    const response = await handle(request);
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
    await settled();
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
  const currentUser = () => userOf(cookie());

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
    ready: site,
    handle,
    userOf,
    staff,
    told,
    tick,
    settled,
    queued,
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

  await Effect.runPromise((await visitor.ready).prepare({ hides: false }));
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
  expect(await phone.userOf(stolen)).toBeNull();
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
  const visitor = browser({
    send: async ({ to }) => {
      emailed.push(to);
      throw new Error("The provider is down.");
    },
  });
  await visitor.ready;
  for (const [to, expected] of [
    [email, [email]],
    ["stranger@walks.example", []],
  ] as const) {
    const { promise: replied, resolve } = Promise.withResolvers<void>();
    beforeQuery(/auth_(?:user|private_verification)/u, () => replied);
    const response = await visitor.send("/email-otp/request-password-reset", { email: to });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(emailed).toEqual([]);
    resolve();
    await visitor.settled();
    expect(emailed.splice(0)).toEqual(expected);
  }
});

it("treats wrong reset codes the same whether or not the address has an account", async () => {
  const started = Date.now();
  await browser().signIn();
  async function guess(to: string, address: string) {
    vi.setSystemTime(started);
    const visitor = browser({}, address);
    const reset = (otp: string) =>
      visitor.send("/email-otp/reset-password", { email: to, otp, password });
    const replies: [number, unknown][] = [];
    async function wrong() {
      const response = await reset("not-it");
      replies.push([response.status, await response.json()]);
    }
    await visitor.send("/email-otp/request-password-reset", { email: to });
    await visitor.settled();
    for (let attempt = 0; attempt < 4; attempt++) await wrong();
    await visitor.send("/email-otp/request-password-reset", { email: to });
    await visitor.settled();
    wait(6 * minute);
    await wrong();
    return replies;
  }
  const known = await guess(email, "198.51.100.1");
  expect(known.map(([status]) => status)).toEqual([400, 400, 400, 403, 400]);
  expect(await guess("stranger@walks.example", "198.51.100.2")).toEqual(known);
});

it("rejects a reset request without an exact email address", async () => {
  await browser().signIn();
  const visitor = browser();
  // A padded address would get its own limit while reaching the same person.
  for (const body of [{}, { email: "walks.example" }, { email: ` ${email}` }]) {
    expect((await visitor.send("/email-otp/request-password-reset", body)).status).toBe(400);
  }
  await visitor.settled();
  expect(visitor.inbox).toEqual([]);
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
    codeEmails: { fr: { subject: "Code {code}", text: "Votre code est {code}. {minutes} min." } },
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

it("refuses a line break in the subject of a sign-in email before the site goes live", async () => {
  const codeEmails = { fr: { subject: "Votre\ncode", text: "Votre code est {code}." } } as const;
  await expect(openSite({ codeEmails }, [])).rejects.toThrow(/subject/u);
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
  const { handle } = visitor;
  expect((await handle(request(custom, { cookie, origin: custom }))).status).toBe(403);
  expect((await handle(request(origin, { cookie, origin: custom }))).status).toBe(403);
  expect((await handle(request(origin, { cookie }))).status).toBe(403);
  expect(await visitor.currentUser()).not.toBeNull();
  addresses.add(custom);
  expect((await handle(request(custom, { cookie, origin }))).status).toBe(403);
  expect((await handle(request(custom, { cookie, origin: custom }))).status).toBe(200);
  addresses.delete(custom);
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
  expect(await two.userOf(one.cookie())).toBeNull();
  const user = await two.signIn();
  expect(await two.userOf(`${one.cookie()}; ${two.cookie()}`)).toEqual(user);
});

it("requires fresh credentials after secret rotation and preserves the visitor's identity", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const code = await visitor.requestCode();
  const rotated = browser({ moduleSecret: crypto.randomUUID() });
  expect(await rotated.userOf(visitor.cookie())).toBeNull();
  expect((await rotated.signInWithCode(code)).status).toBe(400);
  expect(await rotated.signIn()).toEqual(user);
});

it("keeps staff and visitor accounts separate for the same email in one database", async () => {
  await initializeSignIn(env.DB);
  const staff = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  const member = await staff.accept({ email, password: replacement, name: "Adele" });
  assert(member);
  const staffCookie = member.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const visitor = browser();
  const user = await visitor.signIn();
  expect(user.id).not.toBe(member.user.id);
  expect((await visitor.signInWithPassword(replacement)).status).toBe(401);
  expect(await visitor.userOf(staffCookie)).toBeNull();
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

const sessionWrite = /insert into "auth_private_session"/iu;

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

it("ends a sign-in that waits for its second factor when the password is set or replaced", async () => {
  const visitor = browser();
  await visitor.signIn();
  const factor = await visitor.enroll();
  type Browser = ReturnType<typeof browser>;
  async function interrupted(
    start: (other: Browser) => Promise<Response>,
    replace: () => Promise<void>,
  ) {
    wait(5 * minute + 1000);
    const other = browser({}, "203.0.113.9");
    expect(await (await start(other)).json()).toMatchObject({ twoFactorRedirect: true });
    await replace();
    const finished = await other.send("/two-factor/verify-totp", { code: await factor.code() });
    expect(finished.status).toBe(401);
    expect(await other.currentUser()).toBeNull();
  }
  await interrupted(
    async (other) => other.signInWithCode(await other.requestCode()),
    () => visitor.setPassword(),
  );
  await interrupted(
    (other) => other.signInWithPassword(),
    () => visitor.setPassword(replacement),
  );
  await visitor.signInWithPassword(replacement);
  await visitor.send("/two-factor/verify-totp", { code: await factor.code() });
  await interrupted(
    (other) => other.signInWithPassword(replacement),
    async () => {
      const change = { currentPassword: replacement, newPassword: password };
      expect((await visitor.send("/change-password", change)).status).toBe(200);
    },
  );
});

it("lets staff turn off two-step sign-in for one visitor who lost it", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.enroll();
  const other = browser({}, "203.0.113.9");
  const bert = "bert@walks.example";
  await other.send("/sign-in/email-otp", { email: bert, otp: await other.requestCode(bert) });
  await other.enroll();

  const turnOff = "/api/auth/turnOffTwoStep";
  expect(await visitor.staff(turnOff, { email: "stranger@walks.example" })).toEqual({
    visitors: 0,
  });
  expect(await visitor.currentUser()).toEqual(user);
  expect(await visitor.staff(turnOff, { email: "Adele@walks.example" })).toEqual({ visitors: 1 });
  expect(await visitor.currentUser()).toBeNull();
  expect(await visitor.signIn()).toEqual(user);
  expect((await other.session())?.user).toMatchObject({ email: bert, twoFactorEnabled: true });
  const found = (await visitor.ready).findStaffOperation(turnOff);
  expect(found?.permissions).toEqual(["auth.manage"]);
});

it("lets every visitor back in after the module secret is lost", async () => {
  const before = browser();
  const user = await before.signIn();
  const { code } = await before.enroll();
  const visitor = browser({ moduleSecret: crypto.randomUUID() });
  const first = await visitor.signInWithCode(await visitor.requestCode());
  expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
  expect((await visitor.send("/two-factor/verify-totp", { code: await code() })).ok).toBe(false);

  const everyone = { everyone: true };
  expect(await visitor.staff("/api/auth/turnOffTwoStep", everyone)).toEqual({ visitors: 1 });
  expect(await visitor.signIn()).toEqual(user);
  await visitor.enroll();
  expect(await visitor.currentUser()).toEqual(user);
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

const deleted = "event:visitor.deleted";

/** Every row that still names this visitor, by table. */
async function traces(...words: string[]) {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'auth_%'",
  ).all<{ name: string }>();
  const found: Record<string, string> = {};
  for (const { name } of results) {
    const rows = JSON.stringify((await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results);
    if (words.some((word) => rows.includes(word))) found[name] = rows;
  }
  return Object.keys(found).sort();
}

it("deletes a visitor's account at their request, ends every session and tells the site once", async () => {
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  await visitor.enroll();
  const phone = browser({}, "203.0.113.9");
  await phone.signInWithCode(await phone.requestCode());
  await phone.requestCode();
  const other = browser({}, "198.51.100.7");
  const bert = "bert@walks.example";
  await other.send("/sign-in/email-otp", { email: bert, otp: await other.requestCode(bert) });

  const response = await visitor.send("/delete-user", {});
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toMatch(/max-age=0/iu);
  await visitor.settled();
  expect(await traces(user.id)).toEqual(["auth_history"]);
  // The count of requests to one address runs out within five minutes.
  expect(await traces(email)).toEqual(["auth_private_rate_limit"]);
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);
  expect((await other.session())?.user.email).toBe(bert);

  wait(5 * minute + 1000);
  const again = await browser().signIn();
  expect(again.id).not.toBe(user.id);
});

it("asks for a recent sign-in and the password, if there is one, before it deletes an account", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  wait(11 * minute);
  expect((await visitor.send("/delete-user", {})).status).toBe(403);
  await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  expect((await visitor.send("/delete-user", {})).status).toBe(400);
  expect((await visitor.send("/delete-user", { password: replacement })).status).toBe(400);
  wait(11 * minute);
  expect((await visitor.send("/delete-user", { password })).status).toBe(403);
  expect(await visitor.currentUser()).toEqual(user);
  await visitor.signInWithPassword();
  expect((await visitor.send("/delete-user", { password })).status).toBe(200);
  expect(await visitor.currentUser()).toBeNull();
  expect((await visitor.send("/delete-user", {})).status).toBe(401);
});

it("keeps the account when the site's event cannot be saved with the deletion", async () => {
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  await env.DB.prepare(
    `CREATE TRIGGER refuse BEFORE INSERT ON jobs_saved
      BEGIN SELECT RAISE(ABORT, 'No event today'); END`,
  ).run();
  expect((await visitor.send("/delete-user", {})).status).toBe(500);
  expect(await visitor.currentUser()).toEqual(user);
  await env.DB.prepare("DROP TRIGGER refuse").run();
  expect((await visitor.send("/delete-user", {})).status).toBe(200);
  await visitor.settled();
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);
});

const history = "/api/auth/changes.list";

it("lets permitted staff delete an account and remembers who did it for a year", async () => {
  vi.setSystemTime("2027-01-04T09:00:00.000Z");
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  await visitor.enroll();
  await visitor.staff("/api/auth/turnOffTwoStep", { email });
  const remove = "/api/auth/deleteVisitor";
  expect(await visitor.staff(remove, { email: "stranger@walks.example" })).toEqual({
    deleted: false,
  });
  expect(await visitor.staff(remove, { email: "Adele@walks.example" })).toEqual({ deleted: true });
  expect(await visitor.staff(remove, { email })).toEqual({ deleted: false });
  expect(await visitor.staff(remove, { id: user.id })).toEqual({ deleted: false });
  await visitor.settled();
  expect(await visitor.currentUser()).toBeNull();
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);

  const release = await visitor.ready;
  expect(release.findStaffOperation(remove)?.permissions).toEqual(["auth.delete"]);
  expect(release.findStaffOperation(history)?.permissions).toEqual(["auth.visitors"]);
  const at = "2027-01-04T09:00:00.000Z";
  const entry = { id: expect.any(String), at, staff: "priya@walks.example", visitor: user.id };
  const changes = {
    items: [
      { ...entry, deleted: true, twoStepOff: false },
      { ...entry, deleted: false, twoStepOff: true },
    ],
    nextCursor: null,
  };
  expect(await visitor.staff(history, {})).toEqual(changes);

  vi.setSystemTime("2028-01-04T08:00:00.000Z");
  await visitor.tick();
  expect(await visitor.staff(history, {})).toEqual(changes);
  vi.setSystemTime("2028-01-06T09:00:00.000Z");
  await visitor.tick();
  expect(await traces("priya")).toEqual([]);
});

const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Schema.JsonObject),
    nextCursor: Schema.NullOr(Schema.String),
  }),
);

it("lists every account for staff, newest first, and finds one by part of its address", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.enroll();
  const list = async (query: Json) =>
    readPage(await visitor.staff("/api/auth/visitors.list", query));
  const add = (id: string, createdAt: string) =>
    env.DB.prepare(
      `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
        VALUES (?1, '', ?1 || '@walks.example', 1, ?2, ?2)`,
    ).bind(id, createdAt);
  await env.DB.batch([
    add("adela", "2020-01-04T09:00:00.000Z"),
    add("bruno", "2020-01-05T09:00:00.000Z"),
    add("chloe", "2020-01-05T09:00:00.000Z"),
  ]);
  expect((await list({})).items).toMatchObject([
    { id: user.id, email, twoStep: true, createdAt: expect.stringMatching(/^20\d\d-/u) },
    { id: "chloe", twoStep: false },
    { id: "bruno" },
    { id: "adela" },
  ]);
  const first = await list({ limit: 2 });
  expect(first.items).toHaveLength(2);
  // Staff delete the last account on the page, and someone signs up, before they read on.
  await visitor.staff("/api/auth/deleteVisitor", { id: "chloe" });
  await add("dario", "2099-01-05T09:00:00.000Z").run();
  expect(await list({ limit: 2, cursor: first.nextCursor })).toMatchObject({
    items: [{ id: "bruno" }, { id: "adela" }],
    nextCursor: null,
  });

  const search = async (address: Json) =>
    (await list({ where: { email: address } })).items.map(({ id }) => id);
  expect(await search({ contains: " ADEL " })).toEqual([user.id, "adela"]);
  expect(await search({ contains: "b" })).toEqual(["bruno"]);
  expect(await search("Adela@walks.example")).toEqual(["adela"]);
  expect(await search({ contains: "%" })).toEqual([]);
  expect(await search({ empty: true })).toEqual([]);
});

it("lets staff turn off two-step sign-in and delete an account from the page, each with its own permission", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.enroll();
  const run = "/api/auth/visitors.run.turnOffTwoStep";
  const remove = "/api/auth/visitors.delete";
  const press = (id: string) => visitor.staff(run, { id, key: crypto.randomUUID(), input: {} });
  expect(await press(user.id)).toEqual({ status: "done" });
  expect(await visitor.currentUser()).toBeNull();
  // The first reply was lost, so staff press it again.
  expect(await press(user.id)).toEqual({ status: "done" });
  expect(await visitor.staff(remove, { id: user.id })).toEqual({ status: "deleted" });
  expect(await visitor.staff(remove, { id: user.id })).toEqual({ status: "missing" });
  expect(await press(user.id)).toEqual({ status: "missing" });
  expect(readPage(await visitor.staff(history, {})).items).toMatchObject([
    { deleted: true },
    { twoStepOff: true },
  ]);
  const release = await visitor.ready;
  expect(
    ["visitors.list", "changes.list", "visitors.run.turnOffTwoStep", "visitors.delete"].map(
      (name) => release.findStaffOperation("/api/auth/" + name)?.permissions,
    ),
  ).toEqual([["auth.visitors"], ["auth.visitors"], ["auth.manage"], ["auth.delete"]]);
});

it("records a visitor's own deletion, so staff can repeat it by ID after a restore", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const { results } = await env.DB.prepare("SELECT * FROM auth_user").all<Record<string, string>>();
  await visitor.send("/delete-user", {});
  expect(await visitor.staff(history, {})).toMatchObject({
    items: [{ staff: null, deleted: true, visitor: user.id }],
  });
  const [row = {}] = results;
  await env.DB.prepare(
    `INSERT INTO auth_user (${Object.keys(row).join(",")}) VALUES (${Object.keys(row)
      .map(() => "?")
      .join(",")})`,
  )
    .bind(...Object.values(row))
    .run();
  expect(await visitor.staff("/api/auth/deleteVisitor", { id: user.id })).toEqual({
    deleted: true,
  });
  expect(await traces(user.id)).toEqual(["auth_history"]);
});

it("keeps a deletion in reach however many changes follow it", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.staff("/api/auth/deleteVisitor", { email });
  const everyone = { everyone: true };
  expect(await visitor.staff("/api/auth/turnOffTwoStep", everyone)).toEqual({ visitors: 0 });
  const page = async (query: Json) => readPage(await visitor.staff(history, query));
  expect((await page({})).items).toHaveLength(1);

  await env.DB.batch(
    Array.from({ length: 100 }, () =>
      env.DB.prepare(
        "INSERT INTO auth_history (at, staff_id, action) VALUES ('2027-01-04', 'priya', 'two-step-off')",
      ),
    ),
  );
  const { items, nextCursor } = await page({ limit: 100 });
  expect(items).toHaveLength(100);
  expect(items.some(({ deleted: gone }) => gone)).toBe(false);
  expect(await page({ limit: 100, cursor: nextCursor })).toMatchObject({
    items: [{ deleted: true, visitor: user.id }],
    nextCursor: null,
  });
});

it("records one deletion and one event when a visitor and staff delete at the same time", async () => {
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  const batch = vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
    batch.mockRestore();
    expect((await visitor.send("/delete-user", {})).status).toBe(200);
    return env.DB.batch(statements);
  });
  onTestFinished(() => batch.mockRestore());
  expect(await visitor.staff("/api/auth/deleteVisitor", { email })).toEqual({ deleted: false });
  await visitor.settled();
  expect(await visitor.staff(history, {})).toMatchObject({
    items: [{ staff: null, deleted: true, visitor: user.id }],
    nextCursor: null,
  });
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);
});

it("counts wrong passwords for a deletion together with those at sign-in", async () => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  for (let guess = 0; guess < 9; guess++) {
    const from = { "CF-Connecting-IP": `198.51.100.${guess}` };
    const wrong = await visitor.send("/delete-user", { password: replacement }, from);
    expect(wrong.status).toBe(400);
  }
  const last = { "CF-Connecting-IP": "203.0.113.9" };
  expect((await visitor.send("/delete-user", { password }, last)).status).toBe(429);
  expect((await browser({}, "203.0.113.10").signInWithPassword()).status).toBe(429);
  expect(await visitor.currentUser()).not.toBeNull();
});

it.each([
  ["/change-password", (guess: string) => ({ currentPassword: guess, newPassword: replacement })],
  ["/two-factor/enable", (guess: string) => ({ password: guess })],
])("limits password guesses with a stolen session at %s", async (path, body) => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  const from = (host: number) => ({ "CF-Connecting-IP": `198.51.100.${host}` });
  for (let guess = 0; guess < 9; guess++)
    expect((await visitor.send(path, body(`wrong password ${guess}`), from(guess))).status).toBe(
      400,
    );
  expect((await visitor.send(path, body(password), from(9))).status).toBe(429);
  expect((await browser({}, "203.0.113.10").signInWithPassword()).status).toBe(429);
  wait(5 * minute + 1000);
  expect((await visitor.send(path, body(password), from(10))).status).toBe(200);
});

it("forgets an address in the request counts within a day, even on a quiet site", async () => {
  const visitor = browser();
  // A schedule counts from the first check after a release.
  await visitor.tick();
  await visitor.signIn();
  await visitor.send("/delete-user", {});
  expect(await traces(email)).toEqual(["auth_private_rate_limit"]);
  wait(24 * 60 * minute);
  await visitor.tick();
  expect(await traces(email)).toEqual([]);
});

it("tells other modules whether an account still exists", async () => {
  const visitor = browser();
  const { id } = await visitor.signIn();
  const exists = async (user: string) =>
    Effect.runPromise(
      (await visitor.ready).invoke(
        { module: "shop", operation: "exists", input: user },
        { waitUntil: () => {}, callSite: null },
      ),
    );
  expect(await exists(id)).toBe(true);
  const failing = vi.spyOn(env.DB, "prepare").mockImplementation(() => {
    throw new Error("D1 is unavailable.");
  });
  onTestFinished(() => failing.mockRestore());
  await expect(exists(id)).rejects.toThrow("D1 is unavailable.");
  failing.mockRestore();
  await visitor.send("/delete-user", {});
  expect(await exists(id)).toBe(false);
});

it("creates every table and column that Better Auth expects", async () => {
  const plan = await getMigrations({
    ...tables(names),
    plugins: [secondFactor("walks.example")],
    database: env.DB,
  });
  expect(plan.schemaProblems).toEqual([]);
  expect(plan.toBeCreated).toEqual([]);
  expect(plan.toBeAdded).toEqual([]);
});

const readFailures = Schema.decodeUnknownSync(
  Schema.Struct({ items: Schema.Array(Schema.JsonObject) }),
);
const failuresOf = async ({ staff }: ReturnType<typeof browser>) => {
  const { items } = readFailures(await staff("/api/auth/failed-emails.list", {}));
  return items;
};

it("shows staff why emails failed, but not to whom or with which code", async () => {
  vi.setSystemTime("2027-01-04T09:00:00.000Z");
  await browser().signIn();
  const codes: string[] = [];
  const visitor = browser({
    send: async ({ text }) => {
      codes.push(/\d{6}/u.exec(text)?.[0] ?? "");
      throw Object.assign(new Error(`${email} bounced`), { code: "E_RECIPIENT_SUPPRESSED" });
    },
  });
  const code = { email, type: "sign-in" };
  expect((await visitor.send("/email-otp/send-verification-otp", code)).status).toBe(503);
  vi.setSystemTime("2027-01-04T09:10:00.000Z");
  expect((await visitor.send("/email-otp/send-verification-otp", code)).status).toBe(503);
  const reason = "Cloudflare stopped sending to this recipient after a bounce or a complaint.";
  expect(await failuresOf(visitor)).toEqual([
    { id: reason, reason, count: 2, lastAt: "2027-01-04T09:10:00.000Z" },
  ]);
  expect(codes).toHaveLength(2);
  const found = (await visitor.ready).findStaffOperation("/api/auth/failed-emails.list");
  expect(found?.permissions).toEqual(["auth.read"]);

  wait(8 * 24 * 60 * minute);
  expect(await failuresOf(visitor)).toEqual([]);
});

it("shows staff the same after a failed reset, whether or not the address has an account", async () => {
  await browser().signIn();
  const attempted: string[] = [];
  const visitor = browser({
    send: async ({ to }) => {
      attempted.push(to);
      throw Object.assign(new Error("Refused"), { code: "E_RECIPIENT_SUPPRESSED" });
    },
  });
  const listed = [];
  for (const to of ["stranger@walks.example", email]) {
    await visitor.send("/email-otp/request-password-reset", { email: to });
    await visitor.settled();
    listed.push(await failuresOf(visitor));
  }
  expect(attempted).toEqual([email]);
  expect(listed).toEqual([[], []]);
});

it("never stores a live code in readable form", async () => {
  const visitor = browser();
  const codes = [await visitor.requestCode()];
  await visitor.signIn();
  codes.push(await visitor.requestResetCode());
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '_cf%'",
  ).all<{ name: string }>();
  for (const { name } of results) {
    const stored = JSON.stringify((await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results);
    for (const code of codes) expect(stored).not.toContain(code);
  }
});

it("keeps the codes of a simulated site in the test inbox", async () => {
  const visitor = browser({ simulated: true });
  await visitor.send("/email-otp/send-verification-otp", { email, type: "sign-in" });
  expect(await visitor.staff("/api/email/testInbox")).toEqual([
    { to: email, subject: "Your verification code", text: expect.stringMatching(/\d{6}/u) },
  ]);
});
