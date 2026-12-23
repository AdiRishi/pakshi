import type { FormsConfig } from "@repo/forms-contract";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const config: FormsConfig = {
  id: "forms",
  definitions: {
    enquiry: {
      controls: ["integer"],
      required: { places: "integer" },
      initialQuestions: [{ id: "places", label: "How many places?", control: "integer" }],
    },
  },
};

const defaults = {
  DB: env.DB,
  CONFIG: config,
  RUN_ID: "walks",
  STAFF_TOKEN: "test-staff",
  MODE: "simulated",
};

function staff(path: string, method = "GET") {
  return new Request(`https://staff/${path}`, {
    method,
    headers: { Authorization: "Bearer test-staff" },
  });
}

async function start(bindings: ConstructorParameters<typeof Runtime>[1] = defaults) {
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const initialize = await runtime.fetch(staff("initialize", "POST"));
  expect(initialize.ok).toBe(true);
  return { runtime, context, site: new SiteApi(context, bindings) };
}

const input = { revision: 1, idempotencyKey: "first", answers: { places: 5 } };

it("requires a credential issued by this Runtime before accepting the first attempt", async () => {
  const { site } = await start();
  const stale = crypto.randomUUID();
  expect(await site.submit("enquiry", input, stale)).toEqual({ status: "forbidden" });
  const guest = await site.guest(stale);
  expect(await site.submit("enquiry", input, guest)).toMatchObject({ status: "accepted" });
});

it("recognizes the same guest after reinitialization and returns the original receipt", async () => {
  const { site } = await start();
  const guest = await site.guest();
  const accepted = await site.submit("enquiry", input, guest);
  expect(accepted).toMatchObject({ status: "accepted" });
  const restarted = await start();
  const credential = await restarted.site.guest(guest);
  expect(await restarted.site.submit("enquiry", input, credential)).toEqual(accepted);
});

it("keeps the staff inbox off the Site Worker binding even with a staff token", async () => {
  const { runtime, site } = await start();
  const request = staff("submissions");
  expect((await runtime.fetch(request)).status).toBe(200);
  expect((await site.fetch(request)).status).toBe(404);
});

it("fails closed if the host omitted the staff credential", async () => {
  const runtime = new Runtime(createExecutionContext(), {
    DB: env.DB,
    CONFIG: config,
    RUN_ID: "walks",
    MODE: "production",
  });
  const request = new Request("https://staff/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer undefined" },
  });
  expect((await runtime.fetch(request)).status).toBe(401);
});

const withNotifications = { ...config, notify: "duty" };

it("keeps the delivery status of an earlier enquiry after notifications are disabled", async () => {
  const { site, context } = await start({ ...defaults, CONFIG: withNotifications });
  const saved = await site.submit("enquiry", input, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  await waitOnExecutionContext(context);

  const { runtime } = await start();
  const result = await runtime.fetch(staff(`submissions/${saved.receipt}`));
  expect(await result.json()).toMatchObject({ notification: { status: "sent" } });
});

const production = {
  ...defaults,
  MODE: "production",
  CONFIG: withNotifications,
  EMAIL_FROM: "alerts@walks.example",
  EMAIL_TO: "organiser@walks.example",
  EMAIL_DESTINATION: "duty",
};

const connected = { ...production, EMAIL: { send: async () => ({ messageId: "sent" }) } };

it.each([
  ["an unknown deployment mode", { ...connected, MODE: "unknown" }],
  ["a missing email binding", production],
  ["a wrong destination", { ...connected, EMAIL_DESTINATION: "marketing" }],
  ["an invalid sender", { ...connected, EMAIL_FROM: "invalid" }],
  ["a missing recipient", { ...connected, EMAIL_TO: "" }],
])("blocks initialization with %s", async (_, bindings) => {
  const runtime = new Runtime(createExecutionContext(), bindings);
  const response = await runtime.fetch(staff("initialize", "POST"));
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain("@walks.example");
});

it("sends the receipt to the host's recipient and hides the test inbox in production", async () => {
  const messages: (EmailMessageBuilder | EmailMessage)[] = [];
  const { runtime, context } = await start({
    ...production,
    EMAIL: {
      async send(message) {
        messages.push(message);
        return { messageId: "sent" };
      },
    },
  });
  const saved = await runtime.submit("enquiry", input, await runtime.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  await waitOnExecutionContext(context);

  expect(messages).toMatchObject([
    {
      from: "alerts@walks.example",
      to: "organiser@walks.example",
      text: expect.stringContaining(saved.receipt),
    },
  ]);
  const result = await runtime.fetch(staff(`submissions/${saved.receipt}`));
  expect(await result.json()).toMatchObject({ notification: { status: "sent" } });
  expect((await runtime.fetch(staff("test-inbox"))).status).toBe(404);
});

async function pendingSubmission() {
  const { site, runtime, context } = await start({
    ...production,
    EMAIL: {
      async send() {
        throw new Error("Could not deliver to organiser@walks.example");
      },
    },
  });
  const saved = await site.submit("enquiry", input, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  await waitOnExecutionContext(context);
  return { runtime, receipt: saved.receipt };
}

it("keeps the submission readable without exposing a provider's error details", async () => {
  const { runtime, receipt } = await pendingSubmission();
  const result = await runtime.fetch(staff(`submissions/${receipt}`));
  const detail = await result.json();
  expect(detail).toMatchObject({
    answers: { places: 5 },
    notification: { status: "pending", attempts: 1, error: expect.any(String) },
  });
  expect(JSON.stringify(detail)).not.toContain("organiser@walks.example");
});

it("retries a queued receipt only through its original destination", async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { receipt } = await pendingSubmission();
  const other = await start({
    ...connected,
    CONFIG: { ...config, notify: "marketing" },
    EMAIL_DESTINATION: "marketing",
    EMAIL_TO: "marketing@walks.example",
  });
  vi.setSystemTime(Date.now() + 60_000);
  await other.runtime.drain();
  const pending = await other.runtime.fetch(staff(`submissions/${receipt}`));
  expect(await pending.json()).toMatchObject({ notification: { status: "pending", attempts: 2 } });

  const restored = await start(connected);
  vi.setSystemTime(Date.now() + 60_000);
  await restored.runtime.scheduled();
  const sent = await restored.runtime.fetch(staff(`submissions/${receipt}`));
  expect(await sent.json()).toMatchObject({ notification: { status: "sent", attempts: 3 } });
});
