import { expect } from "@playwright/test";
import * as Schema from "effect/Schema";

import { launch, test } from "../installed-site.ts";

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
