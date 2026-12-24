import { expect, type APIRequestContext, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { authenticatedResponse } from "./http.ts";

const mailbox = Schema.decodeUnknownSync(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ email: Schema.String, subject: Schema.String, text: Schema.String }),
    ),
  }),
);

export async function verificationEmail(staff: APIRequestContext, email: string) {
  const response = await authenticatedResponse(staff.get("/test-auth-inbox"));
  const { messages } = mailbox(await response.json());
  const message = messages.find((item) => item.email === email);
  const code = message?.text.match(/\d{6}/u)?.[0];
  if (!message || !code) throw new Error("Missing verification message.");
  return { ...message, code };
}

export async function signInVisitor(page: Page, staff: APIRequestContext, email: string) {
  await page.getByLabel("Your email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const input = page.getByLabel("Your six-digit code", { exact: true });
  await expect(input).toBeVisible();
  const message = await verificationEmail(staff, email);
  await input.fill(message.code);
  await input.press("Enter");
}
