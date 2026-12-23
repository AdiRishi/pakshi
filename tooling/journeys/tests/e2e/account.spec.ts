import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { launch, test } from "../installed-site.ts";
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
  expect(message.locale).toBe("fr");
  await page.route("**/__pakshi/auth/session", (route) => route.abort(), { times: 1 });
  await input.fill(message.code);
  await input.press("Enter");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
  expect((await page.request.get(new URL("/test-auth-inbox", staffURL).href)).status()).toBe(401);
  await page.goto(new URL("/en/account", site).href);
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Your email")).toBeVisible();
  await page.reload();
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
  const session = await page.request.get(new URL("/__pakshi/auth/session", run.site).href);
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
  await page.route("**/__pakshi/auth/session", (route) => route.abort());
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

  await page.unroute("**/__pakshi/auth/session");
  await page.route("**/__pakshi/auth/verify-code", (route) => route.abort(), { times: 1 });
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
  async function confirmEmail(label: string) {
    await click("Email me a code");
    const field = page.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    const message = await verificationEmail(staff, email);
    await field.fill(message.code);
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
  await confirmEmail("Code from our email");
  const enrollment = page.waitForResponse("**/__pakshi/auth/enroll-mfa");
  await click("Continue");
  const { secret } = Schema.decodeUnknownSync(Schema.Struct({ secret: Schema.String }))(
    await (await enrollment).json(),
  );
  const appCode = await createOTP(base32.decode(secret)).totp();
  await page.getByLabel("Code from your authenticator app").fill(appCode);
  return { click, password, email };
}

test("a lost setup reply lets the visitor replace the missing backup codes", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { click } = await prepareAuthenticator(page, run);
  await page.route(
    "**/__pakshi/auth/confirm-mfa",
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await page.route("**/__pakshi/auth/security", (route) => route.abort(), { times: 1 });
  await click("Turn on");
  await expect(page.getByRole("alert")).toContainText("didn't get a reply");
  await click("Turn on");
  await expect(page.getByText(/backup codes didn't reach this page/u)).toBeVisible();
  await expect(page.getByRole("button", { name: "Make new codes" })).toBeVisible();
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
  const code = codes.match(/[a-z0-9]{6}-[a-z0-9]{6}-[a-z0-9]{6}/u)?.[0];
  if (!code) throw new Error("No recovery code was provided.");
  await click("I've saved them");
  await click("Sign out");
  await click("Use a password");
  await page.getByLabel("Your email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await expect(page.getByLabel("Code from your authenticator app")).toBeVisible();
  const securityURL = new URL("/__pakshi/auth/security", site).href;
  expect((await page.request.get(securityURL)).status()).toBe(401);
  await page.route("**/__pakshi/auth/sign-out", (route) => route.abort(), { times: 1 });
  await click("Start again");
  await expect(page.getByRole("alert")).toContainText("couldn't cancel");
  await click("Start again");
  await click("Use a password");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await click("Use a backup code");
  await page.getByLabel("Backup code", { exact: true }).fill(code);
  await page.getByLabel("Backup code", { exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "New backup codes" })).toBeVisible();
  expect(await (await page.request.get(securityURL)).json()).toEqual({
    passwordEnabled: true,
    mfaEnabled: true,
  });
});
