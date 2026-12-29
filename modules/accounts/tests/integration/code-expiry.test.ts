import { expect, it, vi } from "vitest";

import { openSite, visitorOf } from "../site.ts";

const signInPage = "/pakshi/sign-in";
const codePage = "/pakshi/sign-in/code";
const asha = "asha@home.example";

it("expires an unused code and replaces a resent code after its original ten minutes", async ({
  onTestFinished,
}) => {
  // Better Auth checks expiry against the system clock, independently of the site's clock.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const site = await openSite();
  const waiting = site.browser();
  const email = "ravi@home.example";
  const unused = await waiting.submit(await waiting.open(signInPage), signInPage, { email });
  const expired = await site.codeFor(email);
  const browser = site.browser();
  const askAt = async (time: string) => {
    vi.setSystemTime(new Date(`2027-01-01T${time}Z`));
    const page = await browser.submit(await browser.open(signInPage), signInPage, { email: asha });
    return { page, code: await site.codeFor(asha) };
  };
  const first = await askAt("09:00:00");
  expect((await askAt("09:09:30")).code).toBe(first.code);
  const { page, code } = await askAt("09:10:30");
  expect((await waiting.submit(unused, codePage, { code: expired })).status).toBe(422);
  expect(await site.currentId(visitorOf(waiting))).toBeNull();
  expect(code).not.toBe(first.code);
  await browser.submit(page, codePage, { code: first.code });
  expect(visitorOf(browser).session).toBeNull();
  await browser.submit(page, codePage, { code });
  expect(visitorOf(browser).session).not.toBeNull();
});
