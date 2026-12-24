import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

it("sends the site's own wording through the configured sender and keeps the code out of responses", async () => {
  const messages: (EmailMessageBuilder | EmailMessage)[] = [];
  const origin = "https://walks.example.com";
  const bindings: ConstructorParameters<typeof Runtime>[1] = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    JOBS: memoryQueue().queue,
    CONFIG: {
      auth: {
        id: "auth",
        codeEmails: { fr: { subject: "Votre code", text: "Votre code est {code}." } },
      },
    },
    RUN_ID: "account-test",
    SITE_AUTH_SECRET: crypto.randomUUID(),
    SITE_ORIGIN: origin,
    STAFF_TOKEN: "operator-token",
    MODE: "production",
    AUTH_EMAIL_FROM: "accounts@walks.example.com",
    AUTH_EMAIL: {
      async send(message) {
        messages.push(message);
        return { messageId: "sent" };
      },
    },
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const site = siteClient(new SiteApi(context, bindings));
  const headers = { Authorization: "Bearer operator-token" };
  expect(
    (await runtime.fetch(new Request("https://staff/initialize", { method: "POST", headers })))
      .status,
  ).toBe(200);
  const result = await site.authHandle(
    new Request(origin + "/__pakshi/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "Accept-Language": "fr" },
      body: JSON.stringify({ email: "marie@example.com", type: "sign-in" }),
    }),
  );
  expect(await result.json()).toEqual({ success: true });
  expect(messages).toEqual([
    {
      from: "accounts@walks.example.com",
      to: "marie@example.com",
      subject: "Votre code",
      text: expect.stringMatching(/^Votre code est [0-9]{6}\.$/u),
    },
  ]);
  expect(
    (await runtime.fetch(new Request("https://staff/test-auth-inbox", { headers }))).status,
  ).toBe(404);
});
