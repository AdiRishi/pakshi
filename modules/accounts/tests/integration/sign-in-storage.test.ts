import * as Schema from "effect/Schema";
import { assert, beforeAll, expect, it } from "vitest";

import { googleAccessToken, openWithGoogle, simulateGoogle } from "../google.ts";
import { openSite, signIn, visitorOf } from "../site.ts";

beforeAll(simulateGoogle);

const asha = "asha@home.example";
const signInPage = "/pakshi/sign-in";

it("keeps the pending code out of accounts_codes and rejects tokens copied from accounts_sessions", async () => {
  const site = await openSite();
  const browser = site.browser();
  await signIn(site, browser, asha);
  await browser.submit(await browser.open("/pakshi/account"), "/pakshi/sign-out");
  await signIn(site, browser, asha);
  const waiting = site.browser();
  await waiting.submit(await waiting.open(signInPage), signInPage, { email: "ravi@home.example" });
  const code = (await site.codeFor("ravi@home.example")).replace(" ", "");
  expect(code).toMatch(/^\d{8}$/u);
  const codes = await site.rows("SELECT * FROM accounts_codes");
  expect(codes).toHaveLength(1);
  expect(JSON.stringify(codes)).not.toContain(code);

  const [{ token } = {}] = await site.rows("SELECT token FROM accounts_sessions");
  assert(typeof token === "string");
  const visitor = visitorOf(browser);
  expect(await site.currentId(visitor)).toBeTypeOf("string");
  expect(visitor.session).not.toBe(token);
  for (const session of [token, `${token}.${token}`])
    expect(await site.currentId({ ...visitor, session })).toBeNull();
});

it.each(["E_DAILY_LIMIT_EXCEEDED", "E_RECIPIENT_SUPPRESSED"])(
  "retains only the recipient in the failed sign-in job payload after %s",
  async (refusesEmails) => {
    const site = await openSite({ refusesEmails });
    const browser = site.browser();
    await browser.submit(await browser.open(signInPage), signInPage, { email: asha });
    await site.settle();
    const failed = await site.rows("SELECT payload FROM pakshi_jobs_failed");
    const read = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
    expect(failed.map(({ payload }) => read(payload))).toEqual([{ to: asha }]);
  },
);

it("stores the Google login without its access token after repeated sign-ins", async () => {
  const site = await openWithGoogle();
  const email = "asha@gmail.com";
  const id = await site.findOrAdd({ email, name: null, phone: "5123 4567", language: null });
  for (const browser of [site.browser(), site.browser()]) {
    await site.comeWithGoogle(browser, email);
    expect(await site.currentId(visitorOf(browser))).toBe(id);
  }
  const logins = await site.rows("SELECT * FROM accounts_logins");
  expect(logins).toMatchObject([{ provider: "google", account_id: id }]);
  expect(JSON.stringify(logins)).not.toContain(googleAccessToken);
});
