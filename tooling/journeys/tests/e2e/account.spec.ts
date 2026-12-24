import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { callStaff } from "../group-enquiry.ts";
import { roomInMinute } from "../http.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";
import { signInVisitor, verificationEmail } from "../visitor.ts";

test.use({ screenshot: "off" });

test("a visitor can sign in from the French calendar and sign out in English", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff, staffURL } = run;
  const email = "walker@example.com";
  await page.goto(new URL("/fr/account", site).href);
  await page.getByLabel("Votre adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Recevoir un code" }).click();
  const input = page.getByLabel("Votre code à six chiffres");
  await expect(input).toBeVisible();
  const message = await verificationEmail(staff, email);
  expect(message.subject).toBe("Votre code de vérification");
  await page.route("**/__pakshi/auth/get-session", (route) => route.abort(), { times: 1 });
  await input.fill(message.code);
  await input.press("Enter");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
  const inbox = new URL("/api/email/testInbox", staffURL);
  const visitor = { data: "null", headers: { Origin: inbox.origin } };
  expect((await page.request.post(inbox.href, visitor)).status()).toBe(401);
  await page.goto(new URL("/en/account", site).href);
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Your email")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Your email")).toBeVisible();
});

test("Studio shows why sign-in emails failed without naming the visitor", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", "--owner=owner@example.com");
  await callStaff(run.staff, "email/setTestInbox", { available: false });
  await page.goto(new URL("/en/account", run.site).href);
  await page.getByLabel("Your email").fill("walker@example.com");
  const reply = page.waitForResponse("**/send-verification-otp");
  await page.getByRole("button", { name: "Email me a code" }).click();
  expect((await reply).status()).toBe(503);

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Activity" }).click();
  await owner.getByRole("link", { name: "Failed sign-in emails" }).click();
  await expect(owner.getByText("The test inbox is unavailable.")).toBeVisible();
  await expect(owner.getByText("walker@example.com")).toHaveCount(0);
});

test("a visitor deletes their account and the club keeps the booking without their address", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const email = "leaver@example.com";
  const account = new URL("/en/account", run.site).href;
  await page.goto(account);
  await signInVisitor(page, run.staff, email);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const url = new URL("/api/bookings", run.site);
  const session = await page.request.get(new URL("/__pakshi/auth/get-session", run.site).href);
  const { id: expectedVisitorId } = (await session.json()).user;
  const data = {
    key: crypto.randomUUID(),
    places: 3,
    requestedDates: ["2099-05-14"],
    expectedVisitorId,
  };
  await expect(
    await page.request.post(url.href, { headers: { Origin: url.origin }, data }),
  ).toBeOK();
  const bookings = async () => JSON.stringify(await callStaff(run.staff, "data/bookings.list", {}));
  expect(await bookings()).toContain(email);

  await page.getByRole("button", { name: "Delete your account" }).click();
  await expect(page.getByText("with no automatic refund")).toBeVisible();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByText("Your account is deleted.")).toBeVisible();
  await expect.poll(bookings).toContain("Deleted account");
  expect(await bookings()).not.toContain(email);
  await page.goto(account);
  await expect(page.getByLabel("Your email")).toBeVisible();
});

test("bookings require the current visitor and reject a supplied owner or contact", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const email = "walker@example.com";
  await page.goto(new URL("/en/account", run.site).href);
  await signInVisitor(page, run.staff, email);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const session = await page.request.get(new URL("/__pakshi/auth/get-session", run.site).href);
  const { user } = Schema.decodeUnknownSync(
    Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
  )(await session.json());
  const url = new URL("/api/bookings", run.site);
  const headers = { Origin: url.origin };
  const request = { key: crypto.randomUUID(), places: 3, requestedDates: ["2099-05-14"] };
  const attempt = { ...request, expectedVisitorId: user.id };
  const stale = { ...request, expectedVisitorId: crypto.randomUUID() };
  expect((await page.request.post(url.href, { headers, data: stale })).status()).toBe(401);
  for (const data of [
    request,
    { ...attempt, owner: crypto.randomUUID() },
    { ...attempt, contact: "other@example.com" },
  ]) {
    expect((await page.request.post(url.href, { headers, data })).status()).toBe(400);
  }
  await expect(await page.request.post(url.href, { headers, data: attempt })).toBeOK();
  // Nobody can fill the calendar with requests.
  await roomInMinute();
  const more = () => page.request.post(url.href, { headers, data: attempt });
  const statuses = (await Promise.all(Array.from({ length: 21 }, more))).map((r) => r.status());
  expect(new Set(statuses)).toEqual(new Set([200, 429]));
});

test("retrying a booking in a stale tab cannot book for the next visitor", async ({
  weekendWalks,
  page,
  context,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const first = "party@example.com";
  await page.goto(new URL("/en/request-a-date", run.site).href);
  await signInVisitor(page, run.staff, first);
  await page.getByLabel("How many people are coming?").fill("5");
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("grid").getByRole("button").nth(1).click();
  await page.route(
    "**/api/bookings",
    async (route) => {
      await expect(await route.fetch()).toBeOK();
      await route.abort();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Send request" }).click();
  const retry = page.getByRole("button", { name: "Retry request" });
  await expect(retry).toBeVisible();

  // A failed visibility check leaves the first visitor's form on screen.
  await page.route("**/__pakshi/auth/get-session", (route) => route.abort());
  await using account = await context.newPage();
  await account.goto(new URL("/en/account", run.site).href);
  await account.getByRole("button", { name: "Sign out" }).click();
  await signInVisitor(account, run.staff, "other@example.com");
  await expect(account.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(account.getByText("other@example.com", { exact: true })).toBeVisible();
  await retry.click();
  await expect(page.getByLabel("Your email")).toBeVisible();
  await account.reload();
  await expect(account.getByText("You haven't requested a date yet.")).toBeVisible();

  await page.unroute("**/__pakshi/auth/get-session");
  await page.route("**/__pakshi/auth/sign-in/email-otp", (route) => route.abort(), { times: 1 });
  await signInVisitor(page, run.staff, first);
  await expect(page.getByText(/couldn't check the code/u)).toBeVisible();
  await page.getByLabel("Your six-digit code", { exact: true }).press("Enter");
  await retry.click();
  await page.getByRole("link", { name: "See my bookings" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for confirmation" })).toHaveCount(1);
});

async function prepareAuthenticator(page: Page, run: Awaited<ReturnType<typeof launch>>) {
  const { site, staff } = run;
  const email = "river@example.com";
  const password = crypto.randomUUID();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  let previous: string | undefined;
  async function confirmEmail(label: string) {
    await click("Email me a code");
    const field = page.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    const { code } = await verificationEmail(staff, email, previous);
    previous = code;
    await field.fill(code);
  }
  await page.goto(new URL("/en/account", site).href);
  await page.getByLabel("Your email").fill(email);
  await confirmEmail("Your six-digit code");
  await click("Sign in");
  await click("Create password");
  await confirmEmail("Code from our email");
  await page.getByLabel("New password", { exact: true }).fill(password);
  await click("Save password");
  await expect(page.getByRole("button", { name: "Change password" })).toBeVisible();
  await click("Set up");
  await page.getByLabel("Current password", { exact: true }).fill(password);
  const enrollment = page.waitForResponse("**/__pakshi/auth/two-factor/enable");
  await click("Continue");
  const { totpURI } = Schema.decodeUnknownSync(Schema.Struct({ totpURI: Schema.String }))(
    await (await enrollment).json(),
  );
  const secret = new URL(totpURI).searchParams.get("secret");
  if (!secret) throw new Error("No authenticator key was provided.");
  const appCode = await createOTP(base32.decode(secret)).totp();
  await page.getByLabel("Code from your authenticator app").fill(appCode);
  return { click, password, email };
}

test("a lost setup reply still shows the visitor their backup codes", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { click } = await prepareAuthenticator(page, run);
  await page.route(
    "**/__pakshi/auth/two-factor/verify-totp",
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await page.route("**/__pakshi/auth/list-accounts", (route) => route.abort(), { times: 1 });
  await click("Turn on");
  await expect(page.getByRole("alert")).toContainText("didn't get a reply");
  await click("Turn on");
  await expect(page.locator("pre")).toHaveText(/^(?:\w{5}-\w{5}\s*){10}$/u);
});

test("a password alone cannot open an account protected by an authenticator", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site } = run;
  const { click, password, email } = await prepareAuthenticator(page, run);
  await click("Turn on");
  const codes = await page.locator("pre").innerText();
  const code = codes.match(/\w{5}-\w{5}/u)?.[0];
  if (!code) throw new Error("No recovery code was provided.");
  await click("I've saved them");
  await click("Sign out");
  await click("Use a password");
  await page.getByLabel("Your email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await expect(page.getByLabel("Code from your authenticator app")).toBeVisible();
  const sessionURL = new URL("/__pakshi/auth/get-session", site).href;
  expect(await (await page.request.get(sessionURL)).json()).toBeNull();
  await click("Start again");
  await click("Use a password");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await click("Use a backup code");
  await page.getByLabel("Backup code", { exact: true }).fill(code);
  await page.getByLabel("Backup code", { exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "New backup codes" })).toBeVisible();
  expect(await (await page.request.get(sessionURL)).json()).toMatchObject({ user: { email } });
});
