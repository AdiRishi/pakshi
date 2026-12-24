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
          mode: "live",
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
    const setup = await started.json<{ totpURI: string }>();
    const secret = new URL(setup.totpURI).searchParams.get("secret");
    assert(secret);
    const otp = createOTP(base32.decode(secret));
    const confirmed = await send("/two-factor/verify-totp", { code: await otp.totp() });
    assert.equal(confirmed.status, 200);
    return { code: () => otp.totp() };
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
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const user = await visitor.currentUser();
  expect(user).toEqual({ id: expect.any(String), email, name: "" });
  expect(await browser().signIn()).toEqual(user);
});

it("revokes only the signed-out session, even for a copy of its cookie", async () => {
  const phone = browser();
  const laptop = browser();
  const user = await phone.signIn();
  await laptop.signIn();
  const stolen = phone.cookie();
  await phone.send("/sign-out", {});
  expect(await phone.userOf(stolen)).toBeNull();
  expect(await laptop.currentUser()).toEqual(user);
});

it("takes a code once, for five minutes, until three wrong guesses", async () => {
  const visitor = browser();
  const used = await visitor.requestCode();
  expect(await traces(used)).toEqual([]);
  expect((await visitor.signInWithCode(used)).status).toBe(200);
  expect((await visitor.signInWithCode(used)).status).toBe(400);

  const guessed = await visitor.requestCode();
  const wrong = guessed === "000000" ? "111111" : "000000";
  for (let guess = 0; guess < 3; guess++) await visitor.signInWithCode(wrong);
  expect((await visitor.signInWithCode(guessed)).status).toBe(403);

  const late = await visitor.requestCode();
  wait(5 * minute + 1000);
  expect((await visitor.signInWithCode(late)).status).toBe(400);
});

it("creates accounts from emailed codes only", async () => {
  const visitor = browser();
  const account = { email, password, name: "Adele" };
  expect((await visitor.send("/sign-up/email", account)).status).toBe(400);
  expect((await visitor.signInWithPassword()).status).toBe(401);
});

const failuresOf = ({ staff }: ReturnType<typeof browser>) =>
  staff("/api/auth/failed-emails.list", {});

it("tells the visitor that a code was not sent, and staff why but not to whom", async () => {
  vi.setSystemTime("2027-01-04T09:00:00.000Z");
  const visitor = browser({
    send: async () => {
      throw Object.assign(new Error(`${email} bounced`), { code: "E_RECIPIENT_SUPPRESSED" });
    },
  });
  const code = { email, type: "sign-in" };
  const failed = await visitor.send("/email-otp/send-verification-otp", code);
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("bounced");
  const reason = "Cloudflare stopped sending to this recipient after a bounce or a complaint.";
  expect(await failuresOf(visitor)).toMatchObject({
    items: [{ id: reason, reason, count: 1, lastAt: "2027-01-04T09:00:00.000Z" }],
  });
});

it("never shows visitors or staff whether an address has an account", async () => {
  const started = Date.now();
  await browser().signIn();
  const emailed: string[] = [];
  async function reset(to: string, address: string) {
    vi.setSystemTime(started);
    const visitor = browser(
      {
        send: async (message) => {
          emailed.push(message.to);
          throw new Error("The provider is down.");
        },
      },
      address,
    );
    const replies: [number, unknown][] = [];
    async function reply(path: string, body: Record<string, string>) {
      const response = await visitor.send(path, { email: to, ...body });
      replies.push([response.status, await response.json()]);
      await visitor.settled();
    }
    await reply("/email-otp/request-password-reset", {});
    for (let guess = 0; guess < 4; guess++)
      await reply("/email-otp/reset-password", { otp: "not-it", password });
    return { replies, failures: await failuresOf(visitor) };
  }
  const unknown = await reset("stranger@walks.example", "198.51.100.1");
  expect(unknown.replies.map(([status]) => status)).toEqual([200, 400, 400, 400, 403]);
  expect(await reset(email, "198.51.100.2")).toEqual(unknown);
  expect(emailed).toEqual([email]);
});

it("limits codes to one recipient across clients, spellings and endpoints", async () => {
  const attempts = await Promise.all(
    [email, "Adele@walks.example", email, "ADELE@WALKS.EXAMPLE"].map((to, index) => {
      const client = browser({}, `198.51.100.${index}`);
      return index % 2
        ? client.send("/email-otp/request-password-reset", { email: to })
        : client.send("/email-otp/send-verification-otp", { email: to, type: "sign-in" });
    }),
  );
  expect(attempts.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 200, 200, 429]);
  wait(5 * minute + 1000);
  await browser().requestCode();
});

it("counts every password guess for an account together, and still lets an emailed code in", async () => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  const wrong = [
    ["/sign-in/email", { email, password: replacement }],
    ["/change-password", { currentPassword: replacement, newPassword: password }],
    ["/two-factor/enable", { password: replacement }],
    ["/delete-user", { password: replacement }],
  ] as const;
  for (let guess = 0; guess < 9; guess++) {
    const [path, body] = wrong[guess % wrong.length] ?? wrong[0];
    const from = { "CF-Connecting-IP": `198.51.100.${guess}` };
    expect((await visitor.send(path, body, from)).ok).toBe(false);
  }
  const elsewhere = browser({}, "203.0.113.9");
  expect((await elsewhere.signInWithPassword()).status).toBe(429);
  await elsewhere.signIn();
});

it("writes the code email in the visitor's language with the site's wording", async () => {
  const visitor = browser({
    codeEmails: { fr: { subject: "Code {code}", text: "Votre code est {code}. {minutes} min." } },
  });
  const code = { email, type: "sign-in" };
  await visitor.send("/email-otp/send-verification-otp", code, { "Accept-Language": "fr-CA, en" });
  expect(visitor.inbox).toEqual([
    {
      to: email,
      subject: expect.stringMatching(/^Code \d{6}$/u),
      text: expect.stringMatching(/^Votre code est \d{6}\. 5 min\.$/u),
    },
  ]);
});

it("serves the site's own address and its current custom domain, and no other origin", async () => {
  const custom = "https://club.example";
  const visitor = browser();
  await visitor.signIn();
  const cookie = visitor.cookie();
  const signOut = async (host: string, from: string) => {
    const headers = { "Content-Type": "application/json", cookie, origin: from };
    const url = `${host}/__pakshi/auth/sign-out`;
    return (await visitor.handle(new Request(url, { method: "POST", headers, body: "{}" }))).status;
  };
  expect(await signOut(custom, custom)).toBe(403);
  expect(await signOut(origin, custom)).toBe(403);
  addresses.add(custom);
  onTestFinished(() => void addresses.delete(custom));
  expect(await signOut(custom, origin)).toBe(403);
  expect(await visitor.currentUser()).not.toBeNull();
  expect(await signOut(custom, custom)).toBe(200);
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
});

it("revokes every session when a password is set or replaced and accepts only the new one", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.setPassword();
  expect(await visitor.currentUser()).toBeNull();
  await visitor.signInWithPassword();
  await visitor.setPassword(replacement);
  expect(await visitor.currentUser()).toBeNull();
  expect((await visitor.signInWithPassword(password)).status).toBe(401);
  await visitor.signInWithPassword(replacement);
  expect(await visitor.currentUser()).toEqual(user);
});

it("withholds a session until the second factor follows an emailed code or a password", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  const factor = await visitor.enroll({ password });
  const other = browser();
  const first = await other.signInWithCode(await other.requestCode());
  expect(await first.json()).toEqual({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
  expect(await other.currentUser()).toBeNull();
  await other.send("/two-factor/verify-totp", { code: await factor.code(), trustDevice: true });
  expect(await other.currentUser()).toEqual(user);

  await other.send("/sign-out", {});
  const again = await other.signInWithPassword();
  expect(await again.json()).toMatchObject({ twoFactorRedirect: true });
  expect(await other.currentUser()).toBeNull();
});

it("ends other sessions when two-step sign-in is turned on", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  const other = browser();
  await other.signIn();
  await visitor.enroll();
  expect(await other.currentUser()).toBeNull();
  expect(await visitor.currentUser()).toEqual(user);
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
  expect(await visitor.staff(turnOff, { email })).toEqual({ visitors: 1 });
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
  await visitor.signInWithCode(await visitor.requestCode());
  expect((await visitor.send("/two-factor/verify-totp", { code: await code() })).ok).toBe(false);

  const everyone = { everyone: true };
  expect(await visitor.staff("/api/auth/turnOffTwoStep", everyone)).toEqual({ visitors: 1 });
  expect(await visitor.signIn()).toEqual(user);
});

it("asks for a recent sign-in to change the second factor or delete the account", async () => {
  const visitor = browser();
  await visitor.signIn();
  await visitor.enroll();
  wait(11 * minute);
  for (const path of ["/two-factor/disable", "/two-factor/get-totp-uri", "/delete-user"])
    expect((await visitor.send(path, {})).status).toBe(403);
  expect((await visitor.session())?.user.twoFactorEnabled).toBe(true);
});

it("asks for the password too, if there is one, before it deletes an account", async () => {
  const visitor = browser();
  const user = await visitor.signIn();
  await visitor.setPassword();
  await visitor.signInWithPassword();
  expect((await visitor.send("/delete-user", {})).status).toBe(400);
  expect((await visitor.send("/delete-user", { password: replacement })).status).toBe(400);
  expect(await visitor.currentUser()).toEqual(user);
  expect((await visitor.send("/delete-user", { password })).status).toBe(200);
});

const deleted = "event:visitor.deleted";

/** The tables with a row that still has one of these words. */
async function traces(...words: string[]) {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'auth_%'",
  ).all<{ name: string }>();
  const found: string[] = [];
  for (const { name } of results) {
    const rows = JSON.stringify((await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results);
    if (words.some((word) => rows.includes(word))) found.push(name);
  }
  return found.sort();
}

it("deletes a visitor's account at their request, ends every session and tells the site", async () => {
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  await visitor.enroll();
  await browser({}, "203.0.113.9").requestCode();
  const other = browser({}, "198.51.100.7");
  const bert = "bert@walks.example";
  await other.send("/sign-in/email-otp", { email: bert, otp: await other.requestCode(bert) });

  expect((await visitor.send("/delete-user", {})).status).toBe(200);
  await visitor.settled();
  // The history keeps the ID, so staff can repeat the deletion after a restore.
  expect(await traces(user.id)).toEqual(["auth_history"]);
  // The count of requests to one address runs out within five minutes.
  expect(await traces(email)).toEqual(["auth_private_rate_limit"]);
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);
  expect((await other.session())?.user.email).toBe(bert);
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
});

const history = "/api/auth/changes.list";

it("lets permitted staff delete an account and remembers who did it for a year", async () => {
  vi.setSystemTime("2027-01-04T09:00:00.000Z");
  const visitor = browser({ handlers: [deleted] });
  const user = await visitor.signIn();
  const remove = "/api/auth/deleteVisitor";
  expect(await visitor.staff(remove, { id: user.id })).toEqual({ deleted: true });
  expect(await visitor.staff(remove, { id: user.id })).toEqual({ deleted: false });
  await visitor.settled();
  expect(await visitor.currentUser()).toBeNull();
  expect(await visitor.told()).toEqual([{ handler: deleted, id: user.id }]);

  const release = await visitor.ready;
  expect(release.findStaffOperation(remove)?.permissions).toEqual(["auth.delete"]);
  expect(release.findStaffOperation(history)?.permissions).toEqual(["auth.visitors"]);
  const at = "2027-01-04T09:00:00.000Z";
  const staff = "priya@walks.example";
  const items = [
    { id: expect.any(String), at, staff, deleted: true, twoStepOff: false, visitor: user.id },
  ];
  const changes = { items, nextCursor: null };
  vi.setSystemTime("2028-01-04T08:00:00.000Z");
  await visitor.tick();
  expect(await visitor.staff(history, {})).toEqual(changes);
  vi.setSystemTime("2028-01-06T09:00:00.000Z");
  await visitor.tick();
  expect(await traces("priya", email)).toEqual([]);
});

const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Schema.JsonObject),
    nextCursor: Schema.NullOr(Schema.String),
  }),
);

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

it("tells other modules whether an account still exists, and fails when it cannot know", async () => {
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
