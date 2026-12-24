import { expect, type APIRequestContext, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { callStaff } from "./group-enquiry.ts";

const testInbox = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      to: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
      subject: Schema.String,
      text: Schema.String,
    }),
  ),
);

/** Waits for a code newer than `previous`, because reset emails are sent after the reply. */
export async function verificationEmail(
  staff: APIRequestContext,
  email: string,
  previous?: string,
) {
  async function latest() {
    const messages = testInbox(await callStaff(staff, "email/testInbox", null));
    const message = messages.findLast(({ to }) => to === email);
    return message && { ...message, code: message.text.match(/\d{6}/u)?.[0] };
  }
  await expect.poll(async () => (await latest())?.code ?? previous).not.toBe(previous);
  const message = await latest();
  if (!message?.code) throw new Error("Missing verification message.");
  return { ...message, code: message.code };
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
