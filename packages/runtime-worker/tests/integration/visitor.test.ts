import type { Json } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";
import { accounts, startWithVisitors } from "../visitors.ts";

it("sends codes from the operator's address and tells only permitted staff when one fails", async () => {
  const messages: EmailMessageBuilder[] = [];
  let down = false;
  const cloudflare = {
    async send(message: EmailMessageBuilder) {
      if (down)
        throw Object.assign(new Error("marie@example.com"), { code: "E_INTERNAL_SERVER_ERROR" });
      messages.push(message);
      return { messageId: "sent" };
    },
  };
  Object.assign(env, { EMAIL: cloudflare });
  const origin = "https://walks.example.com";
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    JOBS: memoryQueue().queue,
    CONFIG: {
      modules: [
        {
          id: "auth",
          runtime: "@pakshi/auth-runtime",
          options: {
            codeEmails: { fr: { subject: "Votre code", text: "Votre code est {code}." } },
          },
        },
        { id: "email", runtime: "@pakshi/email-runtime", options: {} },
      ],
    },
    RUN_ID: "account-test",
    MODULE_SECRET: crypto.randomUUID(),
    SITE_ORIGIN: origin,
    STAFF_TOKEN: "operator-token",
    MODE: "production",
    PAKSHI_EMAIL_FROM: "accounts@walks.example.com",
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const site = siteClient(new SiteApi(context, bindings));
  const staff = (path: string, permission?: string, input: Json = null) =>
    runtime.fetch(
      new Request("https://staff/" + path, {
        method: "POST",
        headers: {
          Authorization: "Bearer operator-token",
          ...(permission && {
            "X-Pakshi-Staff": "priya",
            "X-Pakshi-Permissions": JSON.stringify([permission]),
          }),
        },
        body: JSON.stringify(input),
      }),
    );
  await setUp(runtime, bindings);
  const requestCode = () =>
    site.authHandle(
      new Request(origin + "/__pakshi/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "Accept-Language": "fr" },
        body: JSON.stringify({ email: "marie@example.com", type: "sign-in" }),
      }),
    );
  expect(await (await requestCode()).json()).toEqual({ success: true });
  expect(messages).toEqual([
    {
      from: "accounts@walks.example.com",
      to: ["marie@example.com"],
      subject: "Votre code",
      text: expect.stringMatching(/^Votre code est [0-9]{6}\.$/u),
    },
  ]);

  down = true;
  expect((await requestCode()).status).toBe(503);
  const list = "api/auth/failed-emails.list";
  expect((await staff(list, "jobs.read", {})).status).toBe(403);
  const failures = await (await staff(list, "auth.read", {})).text();
  expect(JSON.parse(failures)).toMatchObject({
    items: [
      {
        count: 1,
        reason: "Cloudflare Email Service could not send the email (E_INTERNAL_SERVER_ERROR).",
      },
    ],
  });
  expect(failures).not.toContain("marie");
});

it("stays closed without a module secret", async () => {
  const runtime = new Runtime(createExecutionContext(), {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    JOBS: memoryQueue().queue,
    CONFIG: { modules: [] },
    RUN_ID: "no-secret",
    SITE_ORIGIN: "https://walks.example.com",
    STAFF_TOKEN: "operator-token",
    MODE: "production",
  });
  const response = await runtime.fetch(
    new Request("https://staff/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer operator-token" },
    }),
  );
  expect(response.ok).toBe(false);
  expect(await response.text()).toContain("module secret");
});

it("signs visitors in on the site's addresses, and no longer on one that was removed", async () => {
  const club = "https://club.example";
  const { site } = await startWithVisitors({
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    RUN_ID: "addresses",
    MODULE_SECRET: crypto.randomUUID(),
    SITE_ORIGIN: "https://walks.example",
    STAFF_TOKEN: "operator-token",
    MODE: "simulated",
    CONFIG: { modules: accounts },
  });
  const requestCode = async (origin: string) => {
    const request = new Request(origin + "/__pakshi/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marie@example.com", type: "sign-in" }),
    });
    return (await site.authHandle(request)).status;
  };
  expect(await requestCode("https://walks.example")).toBe(200);
  expect(await requestCode(club)).toBe(403);
  await env.DB.prepare("INSERT INTO runtime_addresses VALUES (?, 0)").bind(club).run();
  expect(await requestCode(club)).toBe(200);
  await env.DB.prepare("DELETE FROM runtime_addresses").run();
  expect(await requestCode(club)).toBe(403);
});
