import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { initializeSignIn, makeSignIn, passwordRecovery } from "../../src/index.ts";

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

it("reads the current staff member with one database query", async () => {
  const settings = { db: env.DB, origin, secret: crypto.randomUUID() };
  const member = await makeSignIn(settings).accept(invitation);
  assert(member);
  const prepare = vi.spyOn(env.DB, "prepare");
  onTestFinished(() => prepare.mockRestore());
  const session = await makeSignIn(settings).getSession(sessionHeaders(member.headers));
  expect(session).toEqual(member.user);
  expect(prepare).toHaveBeenCalledTimes(1);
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
