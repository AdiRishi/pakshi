import { afterEach, expect, it, vi } from "vitest";

import type { Browser } from "../browser.ts";
import { openSite, signIn, visitorOf } from "../site.ts";

afterEach(() => void vi.useRealTimers());

const asha = "asha@home.example";
const next = "asha@work.example";
const page = "/pakshi/account/email";
const codePage = `${page}/code`;

const askFor = async (browser: Browser, email: string) =>
  browser.submit(await browser.open(page), page, { email });

it("changes an address with a code that went to the new one, and closes every old way in", async () => {
  const site = await openSite();
  const [browser, old] = [site.browser(), site.browser()];
  await signIn(site, old, asha);
  await signIn(site, browser, asha);
  const id = await site.currentId(visitorOf(browser));
  await site.rows(`INSERT INTO accounts_logins VALUES ('1', 'google', 'g', '${id}', '', '')`);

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

  // An email that they got before they had an account.
  await site.rows(`INSERT INTO pakshi_activity (id, at, operation, did, address, thing_name, changes,
      has_failed) VALUES ('1', 1, 'email.send', '', '${asha}', '"${asha}"', '[]', 0)`);
  const copied = visitorOf(browser);
  const done = await browser.submit(asked, codePage, { code });
  expect(done.html).toContain(next);
  expect(await site.currentId(copied)).toBeNull();
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect(await site.currentId(visitorOf(old))).toBeNull();
  expect(await site.rows("SELECT * FROM accounts_logins")).toEqual([]);
  const [told] = (await site.emails()).filter(({ to }) => to === asha).slice(-1);
  expect(told?.subject).toContain("was changed");
  expect(told?.text).not.toContain(next);

  const phone = site.browser();
  await signIn(site, phone, next);
  expect(await site.currentId(visitorOf(phone))).toBe(id);
  const log = () =>
    site.rows("SELECT operation, thing_name, address, changes FROM pakshi_activity");
  expect(await log()).toContainEqual(
    expect.objectContaining({
      operation: "accounts.new_address",
      changes: expect.stringMatching(/asha@home\.example.*asha@work\.example/u),
    }),
  );
  await site.ask("accounts.delete", { id });
  expect(JSON.stringify(await log())).not.toContain(asha);
});

it("takes the address from a sign-in that the same person never finished", async () => {
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  await signIn(site, site.browser(), next);
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  await browser.submit(details, "/pakshi/sign-in/details", { "field.school": "Hill Road" });
  const asked = await askFor(browser, next);
  const done = await browser.submit(asked, codePage, { code: await site.codeFor(next) });
  expect(done.html).toContain(next);
  expect(await site.rows("SELECT email FROM accounts")).toEqual([{ email: next }]);
});

it("changes nothing without a recent sign-in, or to the address of somebody else", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite();
  const browser = site.browser();
  await site.findOrAdd({ email: next, name: "Asha Rao", phone: null, language: null });
  await signIn(site, browser, asha);
  const asked = await askFor(browser, next);
  // It says so only to somebody who reads the mailbox.
  expect(asked.status).toBe(200);
  const taken = await browser.submit(asked, codePage, { code: await site.codeFor(next) });
  expect(taken.status).toBe(409);
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { email: asha },
  });

  vi.setSystemTime(new Date("2027-01-01T09:11:00Z"));
  const again = await browser.submit(await browser.open(page), page, { email: "new@home.example" });
  expect(again.url.pathname).toBe("/pakshi/sign-in");
  expect((await site.emails()).map(({ to }) => to)).not.toContain("new@home.example");
});
