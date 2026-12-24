import type { FormDefinition } from "@repo/forms-contract";
import { Webhook } from "standardwebhooks";
import { afterEach, expect, it, vi } from "vitest";

import { open, rows, sentEmail, type Site } from "../site.ts";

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
  PAKSHI_FORMS_FRONT_DESK_EMAIL: "front@walks.example",
};

afterEach(() => vi.restoreAllMocks());

/** Stands in for the receiver, which is outside this process. */
function receiver(...statuses: number[]) {
  const received: { id: string | null; body: string; type: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const request = new Request(address, init);
    expect(request.url).toBe(secrets.PAKSHI_FORMS_CRM_URL);
    const body = await request.text();
    new Webhook(secret).verify(body, Object.fromEntries(request.headers));
    const { type } = JSON.parse(body);
    received.push({ id: request.headers.get("Webhook-Id"), body, type });
    return new Response(null, { status: statuses.shift() ?? 200 });
  });
  return received;
}

const outcome = async (site: Site, receipt: string) => {
  const submission = await site.staff("open", { receipt });
  return { notification: submission?.notification, webhook: submission?.webhook };
};

it("shows staff why a notification failed and sends it again when they ask", async () => {
  const site = await open({ definitions, notify: "duty" });
  await site.setTestInbox(false);
  const receipt = await site.accept("trip", input);
  expect((await outcome(site, receipt)).notification).toMatchObject({ status: "pending" });
  expect(await site.staff("resend", { receipt, channel: "notification" })).toEqual({
    resent: false,
  });
  await site.deliver();
  expect((await outcome(site, receipt)).notification).toEqual({
    status: "failed",
    attempts: 3,
    error: "The test inbox is unavailable.",
  });
  expect(await sentEmail()).toEqual([]);
  expect(await site.problems()).toMatchObject([
    {
      module: "forms",
      message: { en: "Notifications or webhooks that failed: 1" },
      open: "/inbox",
    },
  ]);

  await site.setTestInbox(true);
  expect(await site.staff("resend", { receipt, channel: "notification" })).toEqual({
    resent: true,
  });
  expect((await outcome(site, receipt)).notification).toMatchObject({ status: "pending" });
  await site.deliver();
  expect((await outcome(site, receipt)).notification).toEqual({
    status: "sent",
    attempts: 4,
    error: null,
  });
  expect(await sentEmail()).toEqual([
    {
      to: "duty@example.com",
      subject: "New form submission",
      text: `Open submission ${receipt} in the staff inbox to read the answers.`,
    },
  ]);
  expect(await site.problems()).toEqual([]);
  // Staff must not also find a failure that they have already dealt with under Activity.
  expect(await rows("SELECT * FROM jobs_failures")).toEqual([]);
});

it.each(["is still listed", "was dismissed"])(
  "sends a notification again once, under the same ID, when its failed job %s",
  async (state) => {
    const site = await open({ definitions, notify: "duty" });
    await site.setTestInbox(false);
    const receipt = await site.accept("trip", input);
    const sent = site.waiting();
    await site.deliver();
    if (state === "was dismissed") await rows("DELETE FROM jobs_failures");
    await site.setTestInbox(true);
    const resend = () => site.staff("resend", { receipt, channel: "notification" });
    const answers = await Promise.all([resend(), resend()]);
    expect(answers.filter(({ resent }) => resent)).toHaveLength(1);
    expect(site.waiting()).toEqual(sent);
    await site.deliver();
    expect((await outcome(site, receipt)).notification).toMatchObject({ status: "sent" });
    expect(await sentEmail()).toHaveLength(1);
  },
);

it("doesn't send a notification twice when staff also run its job under Activity", async () => {
  const site = await open({ definitions, notify: "duty" });
  await site.setTestInbox(false);
  const receipt = await site.accept("trip", input);
  const [job = ""] = site.waiting();
  await site.deliver();
  expect(await site.retryJob(job)).toEqual({ retried: true });
  await site.staff("resend", { receipt, channel: "notification" });
  expect(site.waiting()).toEqual([job]);
});

it("signs each webhook and keeps its ID when staff send it again", async () => {
  const received = receiver(503, 500, 302);
  const site = await open({ definitions, webhook: "crm" }, { live: true, secrets });
  const receipt = await site.accept("trip", input);
  await site.deliver();
  expect((await outcome(site, receipt)).webhook).toEqual({
    status: "failed",
    attempts: 3,
    error: "The webhook receiver returned HTTP 302.",
  });
  expect(await site.staff("inbox", {})).toMatchObject({
    items: [{ notification: null, webhook: "failed" }],
  });
  await site.staff("resend", { receipt, channel: "webhook" });
  await site.deliver();
  expect((await outcome(site, receipt)).webhook).toMatchObject({ status: "sent", error: null });
  expect(received).toHaveLength(4);
  expect(new Set(received.map(({ id }) => id)).size).toBe(1);
  expect(JSON.parse(received[0]?.body ?? "")).toMatchObject({
    type: "form.submitted",
    data: { form: "trip", receipt, revision: 1, answers: { name: "Ada" }, attachments: {} },
  });
});

it("cancels follow-ups of a submission that staff delete first", async () => {
  const received = receiver();
  const site = await open({ definitions, webhook: "crm" }, { live: true, secrets });
  await site.staff("delete", { receipt: await site.accept("trip", input) });
  await site.deliver();
  expect(received).toEqual([]);
  expect(await rows("SELECT * FROM jobs_failures")).toEqual([]);
});

it("keeps earlier outcomes in the inbox after a release turns notifications off", async () => {
  const noisy = await open({ definitions, notify: "duty" });
  const receipt = await noisy.accept("trip", input);
  await noisy.deliver();
  const quiet = await open({ definitions }, { withEmail: false });
  await quiet.accept("trip", { ...input, idempotencyKey: "another" }, quiet.visitor);
  const { items } = await quiet.staff("inbox", {});
  expect(items.find((item) => item.receipt === receipt)?.notification).toBe("sent");
  expect(items.find((item) => item.receipt !== receipt)?.notification).toBeNull();
});

it.each([
  {
    problem: "a site without the Email module",
    options: { definitions, notify: "duty" },
    host: { withEmail: false },
    message:
      "forms.notify needs Email. Add email() from @pakshi/email to modules in pakshi.config.ts.",
  },
  {
    problem: "a missing recipient",
    options: { definitions, notify: "duty" },
    host: { live: true, secrets },
    message: 'Set PAKSHI_FORMS_DUTY_EMAIL to the address that receives notifications for "duty".',
  },
  {
    problem: "a missing sender",
    options: { definitions, notify: "front-desk" },
    host: { live: true, secrets: { ...secrets, PAKSHI_EMAIL_FROM: "" } },
    message: "Set PAKSHI_EMAIL_FROM to an address of a domain",
  },
  ...[
    "not an address",
    "http://hooks.weekendwalks.org/",
    "https://name:password@hooks.weekendwalks.org/",
    "https://hooks.weekendwalks.org/#",
    "https://localhost/",
    "https://10.0.0.1/",
    "https://[::1]/",
    "https://crm.internal/",
    "https://metadata.google.internal/",
    "https://db.local/",
    "https://hooks.example/",
    "https://hooks.weekendwalks.ogr/",
    "https://co.uk/",
  ].map((address) => ({
    problem: `the webhook address ${address}`,
    options: { definitions, webhook: "crm" },
    host: { live: true, secrets: { ...secrets, PAKSHI_FORMS_CRM_URL: address } },
    message: "Set PAKSHI_FORMS_CRM_URL to a public HTTPS address",
  })),
  {
    problem: "a weak signing secret",
    options: { definitions, webhook: "crm" },
    host: { live: true, secrets: { ...secrets, PAKSHI_FORMS_CRM_SECRET: "whsec_c2hvcnQ=" } },
    message: "Set PAKSHI_FORMS_CRM_SECRET to whsec_",
  },
])("stops a release with $problem and says how to fix it", async ({ options, host, message }) => {
  const error = await open(options, host).catch((cause: unknown) => String(cause));
  expect(error).toContain(message);
  expect(error).not.toContain("c2hvcnQ=");
});

it("accepts a name with a hyphen as one setting", async () => {
  await expect(
    open({ definitions, notify: "front-desk", webhook: "crm" }, { live: true, secrets }),
  ).resolves.toBeDefined();
});
