import { assert, beforeAll, expect, it } from "vitest";

import type { Browser } from "../browser.ts";
import { openWithGoogle, simulateGoogle } from "../google.ts";
import { openSite, signIn, visitorOf } from "../site.ts";

beforeAll(simulateGoogle);

const asha = "asha@gmail.com";
const next = "asha@work.example";
const page = "/pakshi/account/email";
const codePage = `${page}/code`;

const askFor = async (browser: Browser, email: string) =>
  browser.submit(await browser.open(page), page, { email });

it("changes an address with a code that went to the new one, and closes every old way in", async () => {
  const site = await openWithGoogle();
  const [browser, old] = [site.browser(), site.browser()];
  await site.comeWithGoogle(old, asha);
  await signIn(site, browser, asha);
  const id = await site.currentId(visitorOf(browser));
  assert.isNotNull(id);
  expect(await site.currentId(visitorOf(old))).toBe(id);

  const before = await site.call("accounts.open", { id });
  const original = await site.call("accounts.copy", { id, version: before.version });
  expect(original.data["person"]).toMatchObject({ logins: [{ provider: "google" }] });
  const asked = await askFor(browser, " Asha@Work.example");
  const code = await site.codeFor(next);
  // A code for a change signs nobody in, and helps no other account.
  const thief = site.browser("198.51.100.9");
  await signIn(site, thief, "eve@bad.example");
  expect((await thief.submit(asked, codePage, { code })).status).toBe(422);
  const signingIn = await thief.open("/pakshi/sign-in/code", {
    method: "POST",
    body: new URLSearchParams({ email: next, code }),
  });
  expect(signingIn.status).toBe(422);
  expect((await browser.submit(asked, codePage, { code: "1" })).status).toBe(422);

  const copied = visitorOf(browser);
  const done = await browser.submit(asked, codePage, { code });
  expect(done.html).toContain(next);
  expect(await site.currentId(copied)).toBeNull();
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect(await site.currentId(visitorOf(old))).toBeNull();
  const moved = await site.call("accounts.get", { by: { email: next } });
  expect(moved).toMatchObject({ id });
  const opened = await site.call("accounts.open", { id });
  const { data } = await site.call("accounts.copy", { id: opened.id, version: opened.version });
  expect(data).toMatchObject({
    person: { email: next, formerAddresses: [asha], logins: [] },
    activity: expect.arrayContaining([
      expect.objectContaining({ operation: "accounts.new_address" }),
    ]),
  });
  const [told] = (await site.emails()).filter(({ to }) => to === asha).slice(-1);
  expect(told?.subject).toContain("was changed");
  expect(told?.text).not.toContain(next);

  const phone = site.browser();
  await signIn(site, phone, next);
  expect(await site.currentId(visitorOf(phone))).toBe(id);
  expect(await site.call("accounts.get", { by: { email: asha } })).toBeNull();
});

it("takes the address from a sign-in that the same person never finished", async () => {
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  await signIn(site, site.browser(), next);
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  await browser.submit(details, "/pakshi/sign-in/details", { "field.school": "Hill Road" });
  const id = await site.currentId(visitorOf(browser));
  const asked = await askFor(browser, next);
  const done = await browser.submit(asked, codePage, { code: await site.codeFor(next) });
  expect(done.html).toContain(next);
  expect(await site.call("accounts.get", { by: { email: next } })).toMatchObject({
    id,
    school: "Hill Road",
  });
  expect(await site.call("accounts.get", { by: { email: asha } })).toBeNull();
});

it("keeps both profiles intact when the new address belongs to another customer", async () => {
  const site = await openSite();
  const browser = site.browser();
  const other = await site.findOrAdd({
    email: next,
    name: "Asha Rao",
    phone: null,
    language: null,
  });
  await signIn(site, browser, asha);
  const asked = await askFor(browser, next);
  // It says so only to somebody who reads the mailbox.
  expect(asked.status).toBe(200);
  const taken = await browser.submit(asked, codePage, { code: await site.codeFor(next) });
  expect(taken.status).toBe(409);
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { email: asha },
  });

  expect(await site.call("accounts.open", { id: other })).toMatchObject({
    email: next,
    name: "Asha Rao",
    hasAccount: false,
  });
});

it("asks the visitor to sign in again before sending a code to a new address", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock });
  const browser = site.browser();
  await signIn(site, browser, asha);
  clock.now += 11 * 60_000;
  const again = await browser.submit(await browser.open(page), page, { email: "new@home.example" });
  expect(again.url.pathname).toBe("/pakshi/sign-in");
  expect((await site.emails()).map(({ to }) => to)).not.toContain("new@home.example");
});

it("assigns a contested address once and leaves the other customer reachable", async () => {
  const site = await openSite();
  const add = (email: string) => site.call("accounts.create", { person: { email }, invite: false });
  const first = await add(asha);
  const second = await add("ravi@home.example");
  const change = ({ id, version }: typeof first) =>
    site.ask("accounts.change_address", { id, version, email: next });
  const answers = await Promise.all([change(first), change(second)]);
  expect(answers.filter((answer) => "refused" in answer)).toMatchObject([
    { refused: { code: "duplicate", fields: ["email"] } },
  ]);
  const [winner, other] = "ok" in answers[0] ? [first, second] : [second, first];
  expect(answers.filter((answer) => "ok" in answer)).toMatchObject([
    { ok: { id: winner.id, email: next } },
  ]);
  expect(await site.call("accounts.open", { id: winner.id })).toMatchObject({ email: next });
  expect(await site.call("accounts.open", { id: other.id })).toMatchObject({
    email: other.email,
    version: other.version,
  });
  assert.isNotNull(winner.email);
  expect((await site.emails()).map(({ to }) => to).toSorted()).toEqual(
    [winner.email, next].toSorted(),
  );
});
