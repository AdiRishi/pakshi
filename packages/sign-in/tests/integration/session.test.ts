import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { betterAuth } from "better-auth";
import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it } from "vitest";

import { options } from "../../src/directory.ts";
import {
  initializeSignIn,
  initializeSiteSignIn,
  makeSignIn,
  makeSiteSignIn,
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

it("denies a valid provider session that skipped the visitor's second factor", async () => {
  await initializeSiteSignIn(env.DB);
  const settings = { db: env.DB, origin: "https://walks.example", secret: crypto.randomUUID() };
  const site = makeSiteSignIn(settings);
  const { email, password } = credentials;
  const login = await site.verifyCode(email, await site.createCode(email));
  assert(login !== "invalid" && login !== "limited" && login.user);
  const cookie = sessionHeaders(login.headers).get("cookie");
  assert(cookie);
  const session = await site.authenticated(cookie);
  assert(session);
  await site.setPassword(session, await site.createCode(email, "password"), password);
  const setup = await site.enrollMfa(session, await site.createCode(email, "enroll"));
  assert(setup !== "invalid" && setup !== "limited");
  await site.confirmMfa(session, await createOTP(base32.decode(setup.secret)).totp());
  expect((await site.authenticated(cookie))?.security.mfaEnabled).toBe(true);

  const provider = betterAuth({
    ...options("site", settings),
    emailAndPassword: { enabled: true },
  });
  const direct = await provider.api.signInEmail({ body: credentials, returnHeaders: true });
  const headers = sessionHeaders(direct.headers);
  expect((await provider.api.getSession({ headers }))?.user.id).toBe(login.user.id);
  const unverified = headers.get("cookie");
  assert(unverified);
  expect(await site.currentUser(unverified)).toBeNull();
  expect(await site.authenticated(unverified)).toBeNull();
});
