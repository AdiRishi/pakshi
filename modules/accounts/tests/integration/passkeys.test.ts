import { assert, expect, it, vi } from "vitest";

import { askWith, Phone } from "../phone.ts";
import { openSite, signIn, visitorOf } from "../site.ts";

const asha = "asha@home.example";
/** Somebody has made it for an attack. */
const certificate =
  "MIIBgjCCASegAwIBAgIUCcaC5zMckCVm9WtI5Q5CRuXIcIcwCgYIKoZIzj0EAwIwFTETMBEGA1UEAwwKRmFrZSBBcHBsZTAeFw0yNjEyMjYxMTMxNTlaFw0zNTAzMTQxMTMxNTlaMBUxEzARBgNVBAMMCkZha2UgQXBwbGUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQM0IzfyASC3vbD/HdM1ESDV51PLRsvYPEjSB2v5OgZArECyE2ZWdOobMcBWy2h2uE7ugp5gF+L2MLifCRpQMTqo1UwUzAyBgNVHR8EKzApMCegJaAjhiFodHRwczovL2F0dGFja2VyLmV4YW1wbGUvaHVnZS5iaW4wHQYDVR0OBBYEFNb0ekYEMi3ayVUxcmllublMM767MAoGCCqGSM49BAMCA0kAMEYCIQCDIHOZte0y7G0MlQjc9rmE1HIv/q3vyiRE40mT0CBhmwIhALapaFqK0Dfdv+Hwd4FAmvP6ePDRYciiTzv7TNm/kFrg";

/** A site where Asha has a passkey on her phone. */
async function openWithPasskey(options: Parameters<typeof openSite>[0] = {}) {
  const site = await openSite({ pages: { signIn: "/welcome" }, ...options });
  const computer = site.browser();
  await signIn(site, computer, asha);
  const phone = new Phone();
  expect(await phone.add(computer)).toEqual({ status: 200, isAdded: true });
  return { site, computer, phone };
}

it("signs somebody in with a passkey, without an address and with what they had as a guest", async () => {
  const { site, computer, phone } = await openWithPasskey();
  expect((await site.emails()).at(-1)).toMatchObject({
    to: asha,
    subject: "Your account at Tom & <Asha> has a new passkey",
  });
  const later = site.browser();
  later.cookies.set("__Host-pakshi-guest", "guest-1");
  expect(await phone.signIn(later, "/courses?page=2")).toEqual({
    status: 200,
    to: "/courses?page=2",
  });
  const id = await site.currentId(visitorOf(computer));
  expect(await site.currentId(visitorOf(later))).toBe(id);
  expect(site.moves).toContainEqual({ guest: "guest-1", account: id, email: asha });
  expect(await phone.signIn(site.browser(), "/..//evil.example")).toMatchObject({
    to: "https://school.example//evil.example",
  });
});

it("refuses a passkey from a copy of the site, of another phone, or without a finger or a PIN", async () => {
  const { site, phone } = await openWithPasskey();
  const refused = { status: 422, failed: expect.any(String) };
  const tries = [
    (browser: ReturnType<typeof site.browser>) =>
      phone.signIn(browser, "/", { page: "https://school.evil.example" }),
    (browser: ReturnType<typeof site.browser>) => phone.signIn(browser, "/", { isUnlocked: false }),
    (browser: ReturnType<typeof site.browser>) => phone.copied().signIn(browser),
    (browser: ReturnType<typeof site.browser>) => new Phone().signIn(browser),
  ];
  for (const attempt of tries) {
    const browser = site.browser();
    expect(await attempt(browser)).toEqual(refused);
    expect(visitorOf(browser).session).toBeNull();
  }

  // An answer is good for the browser that asked, and once.
  const [mine, thief] = [site.browser(), site.browser()];
  const path = "/pakshi/sign-in/passkey";
  const { options } = await askWith(mine, path);
  await askWith(thief, path);
  const answer = phone.answer(options?.challenge ?? "");
  expect(await askWith(thief, path, { answer })).toEqual(refused);
  const cookies = new Map(mine.cookies);
  expect(await askWith(mine, path, { answer })).toMatchObject({ status: 200 });
  for (const [name, value] of cookies) thief.cookies.set(name, value);
  expect(await askWith(thief, path, { answer })).toEqual(refused);
  for (const nonsense of ["", "{}", "[1]", JSON.stringify({ id: 1 })])
    expect(await askWith(mine, path, { answer: nonsense })).toEqual(refused);
});

it("adds a passkey only for somebody who has just signed in", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock, pages: { signIn: "/welcome" } });
  const browser = site.browser();
  const first = { status: 200, to: "/welcome?returnTo=%2Fyou&language=en-GB" };
  expect(await new Phone().add(browser)).toEqual(first);
  await signIn(site, browser, asha);
  clock.now += 11 * 60_000;
  expect(await new Phone().add(browser)).toEqual(first);
  // Otherwise the sign-in page would lead straight back.
  expect(visitorOf(browser).session).toBeNull();
  await signIn(site, browser, asha);
  expect(await new Phone().add(browser)).toMatchObject({ isAdded: true });
});

it("never loads anything that a certificate of a new passkey names", async ({ onTestFinished }) => {
  const site = await openSite();
  const asked = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Nothing may be loaded."));
  onTestFinished(() => {
    asked.mockRestore();
  });
  const browser = site.browser();
  await signIn(site, browser, "eve@home.example");
  // It names http://attacker.example as the place of the list of revoked certificates.
  const one = Buffer.from(certificate, "base64");
  const attStmt = new Map([["x5c", [one, one]]]);
  for (const fmt of ["apple", "android-key", "packed", "tpm", "fido-u2f"])
    expect(await new Phone().add(browser, { fmt, attStmt })).toMatchObject({ isAdded: true });
  expect(asked).not.toHaveBeenCalled();
});

it("leaves no passkey after a refused enrollment and accepts a new device afterwards", async () => {
  const { site, phone } = await openWithPasskey();
  const browser = site.browser();
  await signIn(site, browser, "eve@home.example");
  const refused = { status: 422, failed: expect.any(String) };
  const long = "x".repeat(1_000_000);
  expect(await new Phone().add(browser, { transports: [long] })).toEqual(refused);
  // It names one ID, and the authenticator's data has that of Asha.
  expect(await phone.add(browser, { id: new Phone().id })).toEqual(refused);
  expect(await phone.add(browser)).toEqual(refused);

  expect(await site.passkeys(browser)).toEqual([]);
  expect(
    await new Phone().add(browser, { transports: ["hybrid", "internal", "carrier pigeon"] }),
  ).toMatchObject({ isAdded: true });
  expect(await site.passkeys(browser)).toHaveLength(1);
});

it("shows people all of their own passkeys and where each was made, and one that they delete opens nothing", async () => {
  const { site, computer, phone } = await openWithPasskey();
  const eve = site.browser();
  await signIn(site, eve, "eve@home.example");
  computer.agent =
    "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
  await new Phone().add(computer);
  const [mine] = await site.passkeys(computer);
  assert.isDefined(mine);
  const { id } = mine;
  const host = "school.example";
  expect(await site.passkeys(computer)).toMatchObject([
    { id, host, browser: null, system: null },
    { host, browser: "Chrome", system: "Android" },
  ]);
  expect(await site.passkeys(eve)).toEqual([]);
  expect(await site.passkeyOwners()).toBe(1);

  await site.ask("accounts.remove_passkey", { id }, { visitor: visitorOf(eve) });
  expect(await site.passkeys(computer)).toHaveLength(2);
  await site.ask("accounts.remove_passkey", { id }, { visitor: visitorOf(computer) });
  expect(await site.passkeys(computer)).toHaveLength(1);
  expect(await phone.signIn(site.browser())).toMatchObject({ status: 422 });
});

it("limits the account to 20 devices and allows a replacement the next day", async () => {
  const clock = { now: Date.now() };
  const { site, computer } = await openWithPasskey({ clock });
  for (let more = 0; more < 19; more++) await new Phone().add(computer);
  const keys = await site.passkeys(computer);
  expect(keys).toHaveLength(20);
  expect(await new Phone().add(computer)).toMatchObject({ status: 422 });
  const [first] = keys;
  assert.isDefined(first);
  await site.ask("accounts.remove_passkey", { id: first.id }, { visitor: visitorOf(computer) });
  expect(await site.passkeys(computer)).toHaveLength(19);
  expect(await new Phone().add(computer)).toMatchObject({ status: 429 });
  clock.now += 86_400_001;
  const replacement = site.browser();
  await signIn(site, replacement, asha);
  expect(await new Phone().add(replacement)).toMatchObject({ isAdded: true });
  expect(await site.passkeys(computer)).toHaveLength(20);
});

it("refuses a working passkey after the site stops admitting its domain", async () => {
  const { site, phone } = await openWithPasskey({
    accounts: { join: { domains: ["home.example"] } },
  });
  expect(await phone.signIn(site.browser())).toMatchObject({ status: 200 });
  expect(await site.deploy({ join: { domains: ["school.example"] } })).toBeUndefined();
  const browser = site.browser();
  expect(await phone.signIn(browser)).toMatchObject({ status: 422 });
  expect(visitorOf(browser).session).toBeNull();
});

it("lets nobody in with a passkey who was blocked, or who comes with a new account in their mailbox", async () => {
  const { site, computer, phone } = await openWithPasskey();
  const id = await site.currentId(visitorOf(computer));
  await site.ask("accounts.block", { id: id ?? "" });
  const refused = { status: 422, failed: expect.any(String) };
  expect(await phone.signIn(site.browser())).toEqual(refused);
  const second = site.browser();
  await signIn(site, second, "asha+2@home.example");
  expect(await new Phone().add(second)).toMatchObject({
    to: "/welcome?returnTo=%2Fyou&language=en-GB",
  });

  // Their phone can be somebody else's by the time that they are let in again.
  await site.ask("accounts.unblock", { id: id ?? "" });
  expect(await phone.signIn(site.browser())).toEqual(refused);
  const again = site.browser();
  await signIn(site, again, asha);
  expect(await site.currentId(visitorOf(again))).toBe(id);
});

it("forgets the passkeys when the address changes, because a stranger who read the old mailbox may have one", async () => {
  const { site, computer, phone } = await openWithPasskey();
  const path = "/pakshi/account/email";
  const email = "asha@new.example";
  const code = await computer.submit(await computer.open(path), path, { email });
  await computer.submit(code, `${path}/code`, { code: await site.codeFor(email) });
  expect(await site.currentId(visitorOf(computer))).not.toBeNull();
  expect(await phone.signIn(site.browser())).toMatchObject({ status: 422 });
});
