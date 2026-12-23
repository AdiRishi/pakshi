import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it, vi } from "vitest";

import { makeAuth, type CodeMessage } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://walks.example";
const secret = crypto.randomUUID();
const email = "adele@walks.example";
const recipient = { email, locale: "fr" };

function fixture(address = origin) {
  const messages: CodeMessage[] = [];
  const settings = {
    origin: address,
    db: env.DB,
    secret,
    send: async (message: CodeMessage) => {
      messages.push(message);
    },
  };
  const auth = makeAuth(settings);

  async function issue() {
    const response = await auth.handle(post("request-code", recipient, address));
    assert.equal(response.status, 200);
    const message = messages.at(-1);
    assert(message);
    return message.code;
  }

  async function login() {
    const code = await issue();
    const response = await auth.handle(post("verify-code", { email, code }, address));
    assert.equal(response.status, 200);
    const cookie = cookieOf(response);
    const user = await auth.currentUser(cookie);
    assert(user);
    return { response, cookie, user };
  }

  return { ...auth, settings, issue, login, messages };
}

function post(path: string, body: Record<string, string>, url = origin, cookie = "") {
  return new Request(`${url}/__pakshi/auth/${path}`, {
    method: "POST",
    headers: { origin: url, "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

beforeEach(() => fixture().initialize());

it("sends a six-digit code in the requested language and signs in the normalized address", async () => {
  const auth = fixture();
  const sent = await auth.handle(
    post("request-code", { ...recipient, email: " Adele@Walks.Example " }),
  );
  expect(sent.status).toBe(200);
  expect(sent.headers.get("cache-control")).toBe("private, no-store");
  expect(await sent.json()).toEqual({ ok: true });
  expect(auth.messages).toEqual([{ ...recipient, code: expect.stringMatching(/^\d{6}$/u) }]);
  const [message] = auth.messages;
  assert(message);
  const verified = await auth.handle(post("verify-code", { email, code: message.code }));
  expect(verified.status).toBe(200);
  expect(await verified.json()).toEqual({ user: { id: expect.any(String), email, name: "" } });
  const header = verified.headers.get("set-cookie");
  expect(header).toMatch(/^__Host-pakshi-site/);
  expect(header).toContain("HttpOnly");
  expect(header).toContain("Secure");
  expect(header).toContain("Path=/");
  expect(header).not.toMatch(/Domain=/iu);
});

it("keeps the same user on repeat sign-in and revokes just the signed-out session", async () => {
  const auth = fixture();
  const first = await auth.login();
  await auth.initialize();
  const second = await fixture().login();
  expect(second.user).toEqual(first.user);
  const cookie = `guest=guest; ${first.cookie}; pakshi-staff=staff`;
  const session = new Request(`${origin}/__pakshi/auth/session`, { headers: { cookie } });
  expect(await (await auth.handle(session)).json()).toEqual({ user: first.user });
  const ended = await auth.handle(post("sign-out", {}, origin, cookie));
  expect(ended.status).toBe(200);
  expect(ended.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await (await auth.handle(session)).json()).toEqual({ user: null });
  expect(await fixture().currentUser(first.cookie)).toBeNull();
  expect(await fixture().currentUser(second.cookie)).toEqual(first.user);
});

it("allows only one concurrent redemption, even across runtime instances", async () => {
  const auth = fixture();
  const code = await auth.issue();
  const redeem = () => fixture().handle(post("verify-code", { email, code }));
  const responses = await Promise.all([redeem(), redeem(), redeem()]);
  expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([
    200, 400, 400,
  ]);
  expect((await redeem()).status).toBe(400);
});

it("locks the code after three wrong guesses but accepts a new code", async () => {
  const auth = fixture();
  const code = await auth.issue();
  const wrong = code === "000000" ? "111111" : "000000";
  for (let attempt = 0; attempt < 3; attempt++) {
    expect((await auth.handle(post("verify-code", { email, code: wrong }))).status).toBe(400);
  }
  expect((await auth.handle(post("verify-code", { email, code }))).status).toBe(429);
  expect((await auth.login()).user.email).toBe(email);
});

it("rejects expired codes and lets the visitor start over", async () => {
  const auth = fixture();
  const code = await auth.issue();
  try {
    vi.setSystemTime(Date.now() + 301000);
    expect((await auth.handle(post("verify-code", { email, code }))).status).toBe(400);
    expect((await auth.login()).user.email).toBe(email);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps delivery failures private and allows a retry", async () => {
  const auth = fixture();
  const offline = makeAuth({
    ...auth.settings,
    send: async () => {
      throw new Error("private provider details");
    },
  });
  const failed = await offline.handle(post("request-code", recipient));
  expect(failed.status).toBe(503);
  expect(failed.headers.get("cache-control")).toBe("private, no-store");
  expect(await failed.json()).toEqual({ ok: false });
  expect((await auth.login()).user.email).toBe(email);
});

it("reserves the last send atomically across spelling variants and forwarded addresses", async () => {
  const auth = fixture();
  await auth.issue();
  await auth.issue();
  const responses = await Promise.all(
    ["Adele@walks.example", " adele@walks.example "].map((address, index) => {
      const request = post("request-code", { ...recipient, email: address });
      request.headers.set("X-Forwarded-For", `192.0.2.${index + 1}`);
      return makeAuth(auth.settings).handle(request);
    }),
  );
  expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([200, 429]);
  expect(auth.messages).toHaveLength(3);
  const code = auth.messages.at(-1)?.code;
  assert(code);
  expect((await auth.handle(post("verify-code", { email, code }))).status).toBe(200);
});

it("caps sends even when every recipient is different", async () => {
  const auth = fixture();
  for (let index = 0; index < 60; index++) {
    const response = await auth.handle(
      post("request-code", { ...recipient, email: `visitor${index}@walks.example` }),
    );
    assert.equal(response.status, 200);
  }
  expect((await fixture().handle(post("request-code", recipient))).status).toBe(429);
});

it("limits guesses across runtimes independently of new delivery requests", async () => {
  const auth = fixture();
  for (let index = 0; index < 10; index++) {
    const response = await auth.handle(post("verify-code", { email, code: "000000" }));
    assert.equal(response.status, 400);
  }
  const code = await auth.issue();
  expect((await fixture().handle(post("verify-code", { email, code }))).status).toBe(429);
});

it("requires the exact canonical or currently registered custom origin on every POST", async () => {
  const auth = fixture();
  const custom = "https://club.example";
  const missing = post("request-code", recipient);
  missing.headers.delete("origin");
  const mismatch = post("request-code", recipient);
  mismatch.headers.set("origin", custom);
  mismatch.headers.set("x-forwarded-host", "club.example");
  expect((await auth.handle(missing)).status).toBe(403);
  expect((await auth.handle(post("request-code", recipient, custom))).status).toBe(403);
  await env.DB.prepare("UPDATE site_auth_origin SET origin=?").bind(custom).run();
  expect((await auth.handle(mismatch)).status).toBe(403);
  expect((await auth.handle(post("request-code", recipient, custom))).status).toBe(200);
  const [message] = auth.messages;
  assert(message);
  await env.DB.prepare("UPDATE site_auth_origin SET origin=NULL").run();
  expect(
    (await auth.handle(post("verify-code", { email, code: message.code }, custom))).status,
  ).toBe(403);
  expect((await auth.handle(new Request(`${custom}/__pakshi/auth/session`))).status).toBe(403);
});

it("rejects provider endpoints and unsupported inputs before delivery", async () => {
  const auth = fixture();
  const form = post("request-code", recipient);
  form.headers.set("Content-Type", "text/plain");
  expect((await auth.handle(post("sign-in/email-otp", recipient))).status).toBe(404);
  for (const request of [
    form,
    post("request-code", { ...recipient, sender: "untrusted@example.com" }),
    post("request-code", { ...recipient, locale: "invalid" }),
    post("request-code", { ...recipient, email: "not an email" }),
    post("request-code", { ...recipient, email: " ".repeat(5000) + email }),
    post("verify-code", { email, code: "12345" }),
  ]) {
    expect((await auth.handle(request)).status).toBe(400);
  }
  expect(auth.messages).toEqual([]);
});

it("selects only this site's cookie when two local ports share a hostname", async () => {
  const one = fixture("http://localhost:4000");
  const two = fixture("http://localhost:4001");
  const first = await one.login();
  expect(await two.currentUser(first.cookie)).toBeNull();
  const second = await two.login();
  const cookie = `${first.cookie}; ${second.cookie}`;
  expect((await one.handle(post("sign-out", {}, one.settings.origin, cookie))).status).toBe(200);
  expect(await one.currentUser(cookie)).toBeNull();
  expect(await two.currentUser(cookie)).toEqual(second.user);
});

it("requires fresh credentials after secret rotation and preserves the visitor's identity", async () => {
  const auth = fixture();
  const first = await auth.login();
  const code = await auth.issue();
  const rotated = makeAuth({ ...auth.settings, secret: crypto.randomUUID() });
  expect(await rotated.currentUser(first.cookie)).toBeNull();
  expect((await rotated.handle(post("verify-code", { email, code }))).status).toBe(400);
  await rotated.handle(post("request-code", recipient));
  const fresh = auth.messages.at(-1);
  assert(fresh);
  const verified = await rotated.handle(post("verify-code", { email, code: fresh.code }));
  expect(await verified.json()).toEqual({ user: first.user });
});

const password = "a very long test password";
const replacement = "a different test password";

function cookieOf(response: Response) {
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert(cookie);
  return cookie;
}

function get(path: string, cookie: string) {
  return new Request(`${origin}/__pakshi/auth/${path}`, { headers: { cookie } });
}

async function signedIn() {
  const auth = fixture();
  const { cookie, user } = await auth.login();
  const submit = (path: string, body: Record<string, string>) =>
    auth.handle(post(path, body, origin, cookie));

  async function issue(purpose: string) {
    const response = await submit("request-security-code", { purpose, locale: "fr" });
    assert.equal(response.status, 200);
    const message = auth.messages.at(-1);
    assert(message);
    expect(message).toEqual({ ...recipient, code: expect.stringMatching(/^\d{6}$/u) });
    return message.code;
  }

  async function setPassword() {
    const response = await submit("set-password", { code: await issue("password"), password });
    assert.equal(response.status, 200);
    expect(await response.json()).toEqual({ ok: true });
  }

  async function startEnrollment() {
    const enrollment = await submit("enroll-mfa", { code: await issue("enroll") });
    assert.equal(enrollment.status, 200);
    expect(enrollment.headers.get("cache-control")).toBe("private, no-store");
    const { secret, uri } = await enrollment.json<{ secret: string; uri: string }>();
    expect(new URL(uri).searchParams.get("secret")).toBe(secret);
    expect(new URL(uri).protocol).toBe("otpauth:");
    return createOTP(base32.decode(secret));
  }

  async function enroll() {
    const otp = await startEnrollment();
    const code = await otp.totp();
    const confirm = await submit("confirm-mfa", { code });
    assert.equal(confirm.status, 200);
    const { recoveryCodes } = await confirm.json<{ recoveryCodes: string[] }>();
    expect(new Set(recoveryCodes).size).toBe(10);
    const [first, second] = recoveryCodes;
    assert(first && second);
    return { first, second, code, otp };
  }

  async function pending(method: "password" | "code" = "code") {
    const response =
      method === "password"
        ? await auth.handle(post("sign-in-password", { email, password }))
        : await auth.handle(post("verify-code", { email, code: await auth.issue() }));
    assert.equal(response.status, 200);
    expect(await response.json()).toEqual({ mfaRequired: true });
    const header = response.headers.get("set-cookie");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("Max-Age=300");
    const challenge = cookieOf(response);
    expect(await fixture().currentUser(challenge)).toBeNull();
    expect(await (await auth.handle(get("session", challenge))).json()).toEqual({ user: null });
    expect((await auth.handle(get("security", challenge))).status).toBe(401);
    return {
      verify: (code: string) => fixture().handle(post("verify-mfa", { code }, origin, challenge)),
      cancel: () => auth.handle(post("sign-out", {}, origin, challenge)),
    };
  }

  return { auth, user, cookie, submit, issue, setPassword, startEnrollment, enroll, pending };
}

it("requires a separate purpose-bound email proof before changing credentials", async () => {
  const { auth, submit, issue, cookie } = await signedIn();
  const code = await auth.issue();
  expect((await submit("set-password", { code, password })).status).toBe(400);
  expect((await submit("enroll-mfa", { code })).status).toBe(400);
  const proof = await issue("password");
  expect((await submit("enroll-mfa", { code: proof })).status).toBe(400);
  expect((await submit("verify-code", { email, code: proof })).status).toBe(400);
  expect((await submit("set-password", { code: proof, password: "short" })).status).toBe(400);
  expect((await submit("set-password", { code: proof, password })).status).toBe(200);
  expect((await submit("set-password", { code: proof, password: replacement })).status).toBe(400);
  expect(await (await auth.handle(get("security", cookie))).json()).toEqual({
    passwordEnabled: true,
    mfaEnabled: false,
  });
});

it("resets a forgotten password after email verification and revokes other sessions", async () => {
  const { auth, user, cookie, submit, issue, setPassword } = await signedIn();
  await setPassword();
  const login = (password: string) => auth.handle(post("sign-in-password", { email, password }));
  const first = await login(password);
  expect(await first.json()).toEqual({ user });
  expect(
    (await submit("set-password", { code: await issue("password"), password: replacement })).status,
  ).toBe(200);
  expect(await auth.currentUser(cookieOf(first))).toBeNull();
  expect(await auth.currentUser(cookie)).toEqual(user);
  expect((await login(password)).status).toBe(400);
  expect(await (await login(replacement)).json()).toEqual({ user });
});

it("gives the same password error for a missing account, missing credential and wrong password", async () => {
  const { auth, setPassword } = await signedIn();
  async function rejected(email: string) {
    const response = await auth.handle(post("sign-in-password", { email, password: replacement }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false });
    expect(response.headers.has("set-cookie")).toBe(false);
  }
  await rejected("unknown@walks.example");
  await rejected(email);
  await setPassword();
  await rejected(email);
});

it("withholds email sign-in until a new authenticator step and prevents step replay", async () => {
  const { user, auth, cookie, enroll, pending } = await signedIn();
  const { otp, code } = await enroll();
  await auth.initialize();
  expect(await auth.currentUser(cookie)).toEqual(user);
  const challenge = await pending();
  expect((await challenge.verify(code)).status).toBe(400);
  try {
    vi.setSystemTime(Date.now() + 30000);
    const next = await otp.totp();
    const verified = await challenge.verify(next);
    expect(await verified.json()).toEqual({ user });
    expect(await auth.currentUser(cookieOf(verified))).toEqual(user);
    expect((await challenge.verify(next)).status).toBe(400);
  } finally {
    vi.useRealTimers();
  }
});

it("lets only one concurrent password challenge spend a recovery code", async () => {
  const { auth, user, setPassword, enroll, pending } = await signedIn();
  await setPassword();
  const { first, second } = await enroll();
  const one = await pending("password");
  const two = await pending("password");
  const attempts = await Promise.all([one.verify(first), two.verify(first)]);
  expect(attempts.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
  const completed = attempts.find((response) => response.ok);
  assert(completed);
  expect(await auth.currentUser(cookieOf(completed))).toEqual(user);
  const unused = attempts[0]?.ok ? two : one;
  expect((await unused.verify(first)).status).toBe(400);
  expect((await unused.verify(second)).status).toBe(200);
});

it("expires a pending identity and permits sign-out to cancel a fresh one", async () => {
  const { setPassword, enroll, pending } = await signedIn();
  await setPassword();
  const { first } = await enroll();
  const challenge = await pending("password");
  try {
    vi.setSystemTime(Date.now() + 301000);
    expect((await challenge.verify(first)).status).toBe(400);
    const fresh = await pending("password");
    expect((await fresh.cancel()).status).toBe(200);
    expect((await fresh.verify(first)).status).toBe(400);
  } finally {
    vi.useRealTimers();
  }
});

it("locks a second factor challenge after three invalid guesses", async () => {
  const { enroll, pending } = await signedIn();
  const { first } = await enroll();
  const challenge = await pending();
  for (let index = 0; index < 3; index++) {
    expect((await challenge.verify("aaaaaa-bbbbbb-cccccc")).status).toBe(400);
  }
  expect((await challenge.verify(first)).status).toBe(429);
});

it("requires enrolled MFA for password changes and rejects re-enrollment", async () => {
  const { enroll, issue, submit } = await signedIn();
  const { first } = await enroll();
  const code = await issue("password");
  expect((await submit("set-password", { code, password })).status).toBe(400);
  expect((await submit("enroll-mfa", { code })).status).toBe(400);
  expect((await submit("set-password", { code, password, factor: first })).status).toBe(200);
  expect((await submit("disable-mfa", { code: first })).status).toBe(400);
});

it("invalidates old recovery codes and outstanding challenges on rotation and disable", async () => {
  const { auth, user, cookie, submit, enroll, pending, setPassword } = await signedIn();
  await setPassword();
  const { first, second } = await enroll();
  const before = await pending("password");
  const rotated = await submit("rotate-recovery-codes", { code: first });
  const { recoveryCodes } = await rotated.json<{ recoveryCodes: string[] }>();
  const [fresh] = recoveryCodes;
  assert(fresh);
  expect((await before.verify(fresh)).status).toBe(400);
  expect((await submit("disable-mfa", { code: second })).status).toBe(400);
  const after = await pending("password");
  expect((await submit("disable-mfa", { code: fresh })).status).toBe(200);
  expect((await after.verify(fresh)).status).toBe(400);
  expect(await auth.currentUser(cookie)).toEqual(user);
  expect(await (await auth.handle(post("sign-in-password", { email, password }))).json()).toEqual({
    user,
  });
});

it("restricts confirmation to the initiating session and expires unfinished enrollment", async () => {
  const { auth, cookie, startEnrollment, submit } = await signedIn();
  const otp = await startEnrollment();
  const other = await auth.login();
  const request = post("confirm-mfa", { code: await otp.totp() }, origin, other.cookie);
  expect((await auth.handle(request)).status).toBe(400);
  try {
    vi.setSystemTime(Date.now() + 301000);
    expect((await submit("confirm-mfa", { code: await otp.totp() })).status).toBe(400);
    expect(await (await auth.handle(get("security", cookie))).json()).toEqual({
      passwordEnabled: false,
      mfaEnabled: false,
    });
  } finally {
    vi.useRealTimers();
  }
});

it("limits password guesses across runtimes without blocking email sign-in", async () => {
  const { auth, user, setPassword } = await signedIn();
  await setPassword();
  for (let i = 0; i < 10; i++) {
    const attempt = await fixture().handle(
      post("sign-in-password", { email, password: replacement }),
    );
    expect(attempt.status).toBe(400);
  }
  expect((await auth.handle(post("sign-in-password", { email, password }))).status).toBe(429);
  expect((await auth.login()).user).toEqual(user);
});

it("denies foreign origins, extra account selectors and trusted-device requests", async () => {
  const { auth, cookie, submit } = await signedIn();
  const read = get("security", cookie);
  read.headers.set("origin", "https://other.example");
  expect((await auth.handle(read)).status).toBe(403);
  expect(
    (await submit("request-security-code", { purpose: "password", ...recipient })).status,
  ).toBe(400);
  expect((await submit("verify-mfa", { code: "123456", trustDevice: "true" })).status).toBe(400);
  expect((await auth.handle(post("set-password", { code: "123456", password }))).status).toBe(401);
  expect(auth.messages).toHaveLength(1);
});
