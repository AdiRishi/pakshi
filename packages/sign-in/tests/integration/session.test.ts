import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { betterAuth } from "better-auth";
import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { options } from "../../src/directory.ts";
import {
  initializeSignIn,
  initializeSiteSignIn,
  makeSignIn,
  makeSiteSignIn,
  passwordRecovery,
} from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://studio.walks.example";
const credentials = { email: "ada@walks.example", password: "the twelve hills" };
const invitation = { ...credentials, name: "Ada" };

beforeEach(() => initializeSignIn(env.DB));

function sessionHeaders(...responses: Headers[]) {
  const cookies = responses.flatMap((headers) => headers.getSetCookie());
  return new Headers({
    cookie: cookies.map((cookie) => cookie.split(";")[0]).join("; "),
  });
}

it("keeps a session across initialization and revokes the original cookie on sign-out", async () => {
  const settings = { origin, db: env.DB, secret: crypto.randomUUID() };
  const accepted = await makeSignIn(settings).accept(invitation);
  assert(accepted);
  const { headers, user } = accepted;
  const [cookie] = headers.getSetCookie();
  expect(cookie).toMatch(/^__Host-/);
  expect(cookie).toContain("Secure");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  expect(cookie).toContain("Path=/");
  expect(cookie).not.toMatch(/Domain=/i);

  await initializeSignIn(env.DB);
  const request = sessionHeaders(headers);
  const directory = makeSignIn(settings);
  expect(await directory.getSession(request)).toEqual(user);
  const expired = await directory.signOut(request);
  expect(expired.getSetCookie()).toContainEqual(expect.stringContaining("Max-Age=0"));
  expect(await makeSignIn(settings).getSession(request)).toBeNull();
});

it("rejects a cookie signed with the previous secret but allows a fresh login", async () => {
  const old = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  const accepted = await old.accept(invitation);
  assert(accepted);
  const current = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  expect(await current.getSession(sessionHeaders(accepted.headers))).toBeNull();
  const signedIn = await current.signIn(credentials);
  assert(signedIn);
  expect(await current.getSession(sessionHeaders(signedIn.headers))).toEqual(accepted.user);
});

it("requires the current password on later invitations and preserves the existing name", async () => {
  const directory = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  const first = await directory.accept(invitation);
  assert(first);
  const later = { ...credentials, email: "Ada@walks.example", name: "Other" };
  expect(await directory.accept({ ...later, password: "another password" })).toBeNull();
  expect((await directory.accept(later))?.user).toEqual(first.user);
  expect((await directory.accept({ ...later, name: "" }))?.user).toEqual(first.user);
});

it("requires a name and at least twelve password characters for a new account", async () => {
  const directory = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  expect(await directory.accept({ ...invitation, name: "  " })).toBeNull();
  expect(await directory.accept({ ...invitation, password: "elevenchars" })).toBeNull();
  expect(await directory.signIn(credentials)).toBeNull();
});

it("keeps simultaneous local sessions separate on the same hostname", async () => {
  const secret = crypto.randomUUID();
  const first = makeSignIn({ db: env.DB, secret, origin: "http://localhost:4000" });
  const second = makeSignIn({ db: env.DB, secret, origin: "http://localhost:4001" });
  const ada = await first.accept(invitation);
  const ben = await second.accept({ ...invitation, email: "ben@walks.example", name: "Ben" });
  assert(ada && ben);
  const request = sessionHeaders(ada.headers, ben.headers);
  expect(await first.getSession(request)).toEqual(ada.user);
  expect(await second.getSession(request)).toEqual(ben.user);
});

it("keeps staff and visitor accounts separate for the same email in one database", async () => {
  const staff = makeSignIn({ db: env.DB, origin, secret: crypto.randomUUID() });
  const member = await staff.accept(invitation);
  assert(member);

  await initializeSiteSignIn(env.DB);
  const site = makeSiteSignIn({
    db: env.DB,
    origin: "https://walks.example",
    secret: crypto.randomUUID(),
  });
  const code = await site.createCode(invitation.email);
  const visitor = await site.verifyCode(invitation.email, code);
  assert(visitor !== "invalid" && visitor !== "limited" && visitor.user);
  expect(await site.signInPassword(invitation.email, invitation.password)).toBe("invalid");
  expect(visitor.user.id).not.toBe(member.user.id);
  expect(visitor.user.email).toBe(member.user.email);
  expect(await staff.getSession(sessionHeaders(visitor.headers))).toBeNull();
  expect(await site.currentUser(sessionHeaders(member.headers).get("cookie") ?? "")).toBeNull();

  const both = sessionHeaders(visitor.headers, member.headers);
  await site.signOut(both.get("cookie") ?? "");
  expect(await staff.getSession(both)).toEqual(member.user);
  expect(await site.currentUser(both.get("cookie") ?? "")).toBeNull();
});

async function passwordAccount() {
  await initializeSiteSignIn(env.DB);
  const settings = { db: env.DB, origin: "https://walks.example", secret: crypto.randomUUID() };
  const site = makeSiteSignIn(settings);
  const { email, password } = credentials;
  const login = await site.verifyCode(email, await site.createCode(email));
  assert(login !== "invalid" && login !== "limited" && login.user);
  const cookie = sessionHeaders(login.headers).get("cookie");
  assert(cookie);
  const change = async (value: string, factor?: string) => {
    const session = await site.authenticated(cookie);
    assert(session);
    const code = await site.createCode(email, "password");
    assert.deepEqual(await site.setPassword(session, code, value, factor), { ok: true });
  };
  const enroll = async () => {
    const session = await site.authenticated(cookie);
    assert(session);
    const setup = await site.enrollMfa(session, await site.createCode(email, "enroll"));
    assert(setup !== "invalid" && setup !== "limited");
    const confirmed = await site.confirmMfa(
      session,
      await createOTP(base32.decode(setup.secret)).totp(),
    );
    assert(confirmed !== "invalid" && confirmed !== "expired");
    const [recovery] = confirmed.recoveryCodes;
    assert(recovery);
    return recovery;
  };
  await change(password);
  const other = makeSiteSignIn(settings);
  return {
    site,
    settings,
    cookie,
    user: login.user,
    enroll,
    login: () => other.signInPassword(email, password),
    reset: (factor?: string) => change("the twenty lakes", factor),
  };
}

it("denies a valid provider session that skipped the visitor's second factor", async () => {
  const { site, settings, cookie, user, enroll } = await passwordAccount();
  await enroll();
  expect((await site.authenticated(cookie))?.security.mfaEnabled).toBe(true);

  const provider = betterAuth({
    ...options("site", settings),
    emailAndPassword: { enabled: true },
  });
  const direct = await provider.api.signInEmail({ body: credentials, returnHeaders: true });
  const headers = sessionHeaders(direct.headers);
  expect((await provider.api.getSession({ headers }))?.user.id).toBe(user.id);
  const unverified = headers.get("cookie");
  assert(unverified);
  expect(await site.currentUser(unverified)).toBeNull();
  expect(await site.authenticated(unverified)).toBeNull();
});

// Pause at the D1 write so both operations still use Better Auth's real password and session flow.
function beforeWrite(pattern: RegExp, overlap: () => Promise<void>) {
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

async function staffAccount() {
  const settings = { db: env.DB, origin, secret: crypto.randomUUID() };
  const staff = makeSignIn(settings);
  const member = await staff.accept(invitation);
  assert(member);
  const recovery = passwordRecovery(settings, { id: crypto.randomUUID(), email: invitation.email });
  const link = await recovery.issue();
  assert(link);
  return {
    staff,
    reset: async () => {
      assert(await recovery.reset(link.token, "the twenty lakes"));
    },
  };
}

it("revokes a staff session created during the password write", async () => {
  const { staff, reset } = await staffAccount();
  let concurrent: Headers | null = null;
  beforeWrite(/update "staff_account"/iu, async () => {
    const signed = await staff.signIn(credentials);
    assert(signed);
    concurrent = sessionHeaders(signed.headers);
  });
  await reset();
  assert(concurrent);
  expect(await staff.getSession(concurrent)).toBeNull();
});

it("withholds a staff session when a reset finishes after checking the old password", async () => {
  const { staff, reset } = await staffAccount();
  beforeWrite(/insert into "staff_session"/iu, reset);
  expect(await staff.signIn(credentials)).toBeNull();
});

it("revokes a session issued while the password reset was writing the credential", async () => {
  const { site, cookie, login, reset } = await passwordAccount();
  let concurrent: string | null = null;
  beforeWrite(/update "site_account"/iu, async () => {
    const signed = await login();
    assert(signed !== "invalid" && signed !== "limited" && signed.user);
    concurrent = sessionHeaders(signed.headers).get("cookie");
  });
  await reset();
  assert(concurrent);
  expect(await site.currentUser(concurrent)).toBeNull();
  expect((await site.currentUser(cookie))?.email).toBe(credentials.email);
});

it("rejects a password checked before a reset when the session is created after it", async () => {
  const { login, reset } = await passwordAccount();
  beforeWrite(/insert into "site_session"/iu, reset);
  expect(await login()).toBe("invalid");
});

it("withholds the second-factor challenge for a superseded password", async () => {
  const { login, reset, enroll } = await passwordAccount();
  const recovery = await enroll();
  beforeWrite(/insert into "site_session"/iu, () => reset(recovery));
  expect(await login()).toBe("invalid");
});
