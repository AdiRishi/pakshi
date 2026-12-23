import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

it("sends a French code to the visitor through the configured sender and keeps it out of all responses", async () => {
  const messages: (EmailMessageBuilder | EmailMessage)[] = [];
  const origin = "https://walks.example.com";
  const bindings: ConstructorParameters<typeof Runtime>[1] = {
    DB: env.DB,
    CONFIG: { auth: { id: "auth" } },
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
  const site = new SiteApi(context, bindings);
  const headers = { Authorization: "Bearer operator-token" };
  expect(
    (await runtime.fetch(new Request("https://staff/initialize", { method: "POST", headers })))
      .status,
  ).toBe(200);
  const result = await site.authHandle(
    new Request(origin + "/__pakshi/auth/request-code", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marie@example.com", locale: "fr" }),
    }),
  );
  expect(await result.json()).toEqual({ ok: true });
  expect(messages).toMatchObject([
    {
      from: "accounts@walks.example.com",
      to: "marie@example.com",
      text: expect.stringMatching(/code de vérification est [0-9]{6}/u),
    },
  ]);
  expect(
    (await runtime.fetch(new Request("https://staff/test-auth-inbox", { headers }))).status,
  ).toBe(404);
});
