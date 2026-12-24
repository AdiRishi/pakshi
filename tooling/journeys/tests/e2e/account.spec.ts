import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { expect } from "@playwright/test";
import * as Schema from "effect/Schema";

import { launch, test } from "../installed-site.ts";
import { signInVisitor, verificationEmail } from "../visitor.ts";

test.use({ screenshot: "off" });

const readEnrolment = Schema.decodeUnknownSync(Schema.Struct({ totpURI: Schema.String }));

test("a visitor signs in with a code, adds a password and an authenticator app, and deletes the account", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const email = "river@example.com";
  const password = crypto.randomUUID();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await page.goto(new URL("/en/account", run.site).href);
  await signInVisitor(page, run.staff, email);

  await click("Create password");
  const { code: used } = await verificationEmail(run.staff, email);
  await click("Email me a code");
  await field("Code from our email").fill((await verificationEmail(run.staff, email, used)).code);
  await field("New password").fill(password);
  await click("Save password");
  await click("Set up");
  await field("Current password").fill(password);
  const enrolment = page.waitForResponse("**/__pakshi/auth/two-factor/enable");
  await click("Continue");
  const { totpURI } = readEnrolment(await (await enrolment).json());
  const secret = new URL(totpURI).searchParams.get("secret");
  if (!secret) throw new Error("No authenticator key was provided.");
  const app = createOTP(base32.decode(secret));
  await field("Code from your authenticator app").fill(await app.totp());
  await click("Turn on");
  await expect(page.locator("pre")).toHaveText(/^(?:\w{5}-\w{5}\s*){10}$/u);
  await click("I've saved them");

  await click("Sign out");
  await click("Use a password");
  await field("Your email").fill(email);
  await field("Password").fill(password);
  await click("Sign in");
  await field("Code from your authenticator app").fill(await app.totp());
  await field("Code from your authenticator app").press("Enter");
  await expect(page.getByText(email, { exact: true })).toBeVisible();

  await click("Delete your account");
  await field("Current password").fill(password);
  await click("Delete for good");
  await expect(page.getByText("Your account is deleted.")).toBeVisible();
  await page.reload();
  await expect(field("Your email")).toBeVisible();
});
