import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { launch, test } from "../installed-site.ts";

test.use({ screenshot: "off" });

const mailbox = Schema.decodeUnknownSync(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ email: Schema.String, code: Schema.String, locale: Schema.String }),
    ),
  }),
);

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
  const { messages } = mailbox(await (await staff.get("/test-auth-inbox")).json());
  const message = messages.find((m) => m.email === email);
  if (!message || message.locale !== "fr") throw new Error("Missing French sign-in email.");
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

async function prepareAuthenticator(page: Page, run: Awaited<ReturnType<typeof launch>>) {
  const { site, staff } = run;
  const email = "river@example.com";
  const password = crypto.randomUUID();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  async function confirmEmail(label: string) {
    await click("Email me a code");
    const field = page.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    const { messages } = mailbox(await (await staff.get("/test-auth-inbox")).json());
    const message = messages.find((m) => m.email === email);
    if (!message) throw new Error("Missing verification message.");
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
