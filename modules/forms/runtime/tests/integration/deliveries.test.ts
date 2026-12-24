import type { FormDefinition } from "@repo/forms-contract";
import { Webhook } from "standardwebhooks";
import { afterEach, expect, it, vi } from "vitest";

import { open, sentEmail } from "../site.ts";

const definition: FormDefinition = {
  controls: ["text"],
  required: {},
  initialQuestions: [{ id: "name", label: "Name", control: "text" }],
};
const definitions = { trip: definition };
const input = { revision: 1, idempotencyKey: "once", answers: { name: "Ada" } };

const secret = "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const secrets = {
  PAKSHI_EMAIL_FROM: "desk@walks.example",
  PAKSHI_FORMS_CRM_URL: "https://crm.weekendwalks.org/hook?key=private",
  PAKSHI_FORMS_CRM_SECRET: secret,
};

afterEach(() => vi.restoreAllMocks());

/** Stands in for the receiver, which is outside this process and checks each signature. */
function receiver(...statuses: number[]) {
  const received: { id: string | null; body: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const request = new Request(address, init);
    expect(request.url).toBe(secrets.PAKSHI_FORMS_CRM_URL);
    const body = await request.text();
    new Webhook(secret).verify(body, Object.fromEntries(request.headers));
    received.push({ id: request.headers.get("Webhook-Id"), body });
    return new Response(null, { status: statuses.shift() ?? 200 });
  });
  return received;
}

it("shows staff why a notification failed and sends it again when they ask", async () => {
  const site = await open({ definitions, notify: "duty" });
  await site.setTestInbox(false);
  const receipt = await site.accept("trip", input);
  await site.deliver();
  expect(await site.staff("open", { receipt })).toMatchObject({
    notification: { status: "failed", attempts: 3, error: "The test inbox is unavailable." },
  });

  await site.setTestInbox(true);
  await site.staff("resend", { receipt, channel: "notification" });
  await site.deliver();
  expect(await site.staff("open", { receipt })).toMatchObject({
    notification: { status: "sent", error: null },
  });
  expect(await sentEmail()).toMatchObject([
    { to: "duty@example.com", text: expect.stringContaining(receipt) },
  ]);
});

it("signs each webhook and keeps its ID when staff send it again", async () => {
  const received = receiver(503, 500, 302);
  const site = await open({ definitions, webhook: "crm" }, { live: true, secrets });
  const receipt = await site.accept("trip", input);
  await site.deliver();
  expect(await site.staff("open", { receipt })).toMatchObject({ webhook: { status: "failed" } });
  await site.staff("resend", { receipt, channel: "webhook" });
  await site.deliver();
  expect(await site.staff("open", { receipt })).toMatchObject({ webhook: { status: "sent" } });
  expect(received).toHaveLength(4);
  expect(new Set(received.map(({ id }) => id)).size).toBe(1);
  expect(JSON.parse(received[0]?.body ?? "")).toMatchObject({
    type: "form.submitted",
    data: { form: "trip", receipt, answers: { name: "Ada" } },
  });
});

it("sends nothing about a submission that staff delete first", async () => {
  const received = receiver();
  const site = await open({ definitions, webhook: "crm" }, { live: true, secrets });
  await site.staff("delete", { receipt: await site.accept("trip", input) });
  await site.deliver();
  expect(received).toEqual([]);
});

it.each([
  {
    problem: "nobody to notify",
    options: { definitions, notify: "duty" },
    changed: {},
    message: "Set PAKSHI_FORMS_DUTY_EMAIL",
  },
  {
    problem: "a webhook to a private network",
    options: { definitions, webhook: "crm" },
    changed: { PAKSHI_FORMS_CRM_URL: "https://10.0.0.1/" },
    message: "Set PAKSHI_FORMS_CRM_URL to a public HTTPS address",
  },
  {
    problem: "a webhook without encryption",
    options: { definitions, webhook: "crm" },
    changed: { PAKSHI_FORMS_CRM_URL: "http://crm.weekendwalks.org/" },
    message: "Set PAKSHI_FORMS_CRM_URL to a public HTTPS address",
  },
])("stops a live release with $problem", async ({ options, changed, message }) => {
  const release = open(options, { live: true, secrets: { ...secrets, ...changed } });
  await expect(release).rejects.toThrow(message);
});
