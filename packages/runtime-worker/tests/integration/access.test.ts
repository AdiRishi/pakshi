import type { FormsConfig, InboxChange, UploadInput } from "@repo/forms-contract";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Webhook } from "standardwebhooks";
import { expect, it, vi } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FORM_FILES: R2Bucket;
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
  JOBS: memoryQueue().queue,
  CONFIG: { forms: config },
  RUN_ID: "walks",
  STAFF_TOKEN: "test-staff",
  FORM_REPLAY_SECRET: crypto.randomUUID(),
  MODE: "simulated",
};

function staff(path: string, method = "GET", body?: InboxChange | { email: string }) {
  return new Request(`https://staff/${path}`, {
    method,
    headers: { Authorization: "Bearer test-staff", "Content-Type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

async function start(bindings: ConstructorParameters<typeof Runtime>[1] = defaults) {
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const initialize = await runtime.fetch(staff("initialize", "POST"));
  expect(await initialize.text()).toBe(bindings.RUN_ID);
  const binding = new SiteApi(context, bindings);
  return { runtime, context, binding, site: siteClient(binding) };
}

const input = { revision: 1, idempotencyKey: "first", answers: { places: 5 } };

const photo = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
);
const upload = {
  revision: 1,
  question: "photo",
  filename: "trail.png",
  type: "image/png",
  size: photo.length,
} satisfies UploadInput;
const attachments: FormsConfig = {
  id: "forms",
  definitions: {
    enquiry: {
      controls: ["file"],
      required: { photo: "file" },
      initialQuestions: [
        { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: 1024 },
      ],
    },
  },
};
const withFiles = { ...defaults, CONFIG: { forms: attachments }, FORM_FILES: env.FORM_FILES };

function photoRequest() {
  return new Request("https://site/upload", { method: "POST", body: photo });
}

it("rejects unauthorized uploads and malformed metadata before reading the file", async () => {
  const { site } = await start(withFiles);
  let read = false;
  function unread() {
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          read = true;
          controller.enqueue(photo);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return new Request("https://site/upload", { method: "POST", body });
  }
  for (const credential of [undefined, crypto.randomUUID()]) {
    expect(await site.upload("enquiry", upload, unread(), credential)).toEqual({
      status: "forbidden",
    });
  }
  const guest = await site.guest();
  const disabled = siteClient(new SiteApi(createExecutionContext(), defaults));
  expect(await disabled.upload("enquiry", upload, unread(), guest)).toEqual({
    status: "forbidden",
  });
  expect(
    await site.upload("enquiry", { ...upload, filename: "../trail.png" }, unread(), guest),
  ).toEqual({ status: "invalid", errors: { form: "file" } });
  expect(read).toBe(false);
  expect(await site.upload("enquiry", upload, unread(), guest)).toMatchObject({
    status: "uploaded",
  });
});

it("only the uploading guest can attach a file and only staff can download it", async () => {
  const { runtime, site, binding } = await start(withFiles);
  const guest = await site.guest();
  const file = await site.upload("enquiry", upload, photoRequest(), guest);
  if (file.status !== "uploaded") throw new Error(file.status);
  const submission = { ...input, answers: { photo: file.id } };
  expect(await site.submit("enquiry", submission, await site.guest())).toEqual({
    status: "invalid",
    errors: { photo: "file" },
  });
  const result = await site.submit("enquiry", submission, guest);
  if (result.status !== "accepted") throw new Error(result.status);
  const path = `attachments/${result.receipt}?question=photo`;
  expect((await binding.fetch(staff(path))).status).toBe(404);
  expect((await runtime.fetch(new Request(`https://staff/${path}`))).status).toBe(401);
  const request = staff(path);
  request.headers.set("X-Pakshi-Staff", "editor");
  request.headers.set("X-Pakshi-Permissions", JSON.stringify(["content.edit"]));
  expect((await runtime.fetch(request)).status).toBe(403);
  request.headers.set("X-Pakshi-Permissions", JSON.stringify(["inbox.read"]));
  const download = await runtime.fetch(request);
  expect(download.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await download.bytes()).toEqual(photo);
});

it("scheduled cleanup removes an abandoned file after its reservation expires", async () => {
  const { runtime, site } = await start(withFiles);
  const file = await site.upload("enquiry", upload, photoRequest(), await site.guest());
  expect(file.status).toBe("uploaded");
  await runtime.scheduled();
  expect((await env.FORM_FILES.list()).objects).toHaveLength(1);
  await env.DB.prepare("UPDATE forms_uploads SET expires_at = 0").run();
  await runtime.scheduled();
  expect((await env.FORM_FILES.list()).objects).toEqual([]);
});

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

it("erases the file and answers while preserving the receipt across a restart", async () => {
  const { runtime, site } = await start(withFiles);
  const guest = await site.guest();
  const photo = await site.upload("enquiry", upload, photoRequest(), guest);
  if (photo.status !== "uploaded") throw new Error(photo.status);
  const submission = { ...input, answers: { photo: photo.id } };
  const saved = await site.submit("enquiry", submission, guest);
  if (saved.status !== "accepted") throw new Error(saved.status);
  const path = "submissions/" + saved.receipt;
  const request = staff(path, "DELETE");
  request.headers.set("X-Pakshi-Staff", "coordinator");
  request.headers.set("X-Pakshi-Permissions", JSON.stringify(["inbox.read", "inbox.manage"]));
  expect((await runtime.fetch(request)).status).toBe(403);
  expect((await runtime.fetch(staff(path, "DELETE"))).status).toBe(204);
  expect((await runtime.fetch(staff(path))).status).toBe(404);
  expect((await runtime.fetch(staff(`attachments/${saved.receipt}?question=photo`))).status).toBe(
    404,
  );
  const restarted = await start(withFiles);
  await restarted.runtime.scheduled();
  expect((await env.FORM_FILES.list()).objects).toEqual([]);
  expect(await restarted.site.submit("enquiry", submission, guest)).toEqual(saved);
  expect(await (await restarted.runtime.fetch(staff("submissions"))).json()).toEqual([]);
});

it("keeps the staff inbox off the Site Worker binding even with a staff token", async () => {
  const { runtime, binding } = await start();
  const request = staff("submissions");
  expect((await runtime.fetch(request)).status).toBe(200);
  expect((await binding.fetch(request)).status).toBe(404);
});

it("only inbox readers can fetch the unread count without request details", async () => {
  const { runtime, site, binding } = await start();
  const saved = await site.submit("enquiry", input, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  const request = staff("inbox/unread");
  expect((await binding.fetch(request)).status).toBe(404);
  expect((await runtime.fetch(new Request(request.url))).status).toBe(401);
  request.headers.set("X-Pakshi-Staff", "coordinator");
  request.headers.set("X-Pakshi-Permissions", JSON.stringify(["forms.edit"]));
  expect((await runtime.fetch(request)).status).toBe(403);
  request.headers.set("X-Pakshi-Permissions", JSON.stringify(["inbox.read"]));
  const response = await runtime.fetch(request);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ unread: 1 });
});

const standalone = {
  ...defaults,
  STAFF_ORIGIN: "https://staff",
  STAFF_PROJECT: "walks",
  STAFF_SECRET: crypto.randomUUID(),
};
const owner = { email: "ada@walks.example" };

it("lets the first standalone owner archive a submission in Studio", async () => {
  const { runtime, site } = await start(standalone);
  const saved = await site.submit("enquiry", input, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  const bootstrap = await runtime.fetch(staff("bootstrap", "POST", owner));
  expect(bootstrap.ok).toBe(true);
  const { token } = await bootstrap.json<{ token: string }>();
  const accepted = await runtime.fetch(
    new Request("https://staff/invitations/accept", {
      method: "POST",
      headers: { origin: standalone.STAFF_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ token, name: "Ada", password: "the mountain trail" }),
    }),
  );
  expect(await accepted.json()).toMatchObject({ project: "walks", owner: true, ...owner });
  const cookie = accepted.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const headers = { cookie, origin: standalone.STAFF_ORIGIN, "Content-Type": "application/json" };
  const get = (path: string) => runtime.fetch(new Request(`https://staff/${path}`, { headers }));
  expect(await (await get("forms")).json()).toMatchObject([{ id: "enquiry", revision: 1 }]);
  const inbox = await get("inbox?status=unread");
  expect(inbox.headers.get("Cache-Control")).toBe("no-store");
  expect(await inbox.json()).toMatchObject({ unread: 1, items: [{ receipt: saved.receipt }] });
  const archive = await runtime.fetch(
    new Request(`https://staff/inbox/${saved.receipt}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ archived: true }),
    }),
  );
  expect(archive.status).toBe(204);
  expect(await (await get("inbox")).json()).toMatchObject({ unread: 0, items: [] });
  expect(await (await get("inbox?status=archived")).json()).toMatchObject({
    items: [{ receipt: saved.receipt, archived: true }],
  });
});

it("allows the standalone operator to recover the sole owner without reopening setup", async () => {
  const { runtime } = await start(standalone);
  const post = (path: string, body: Record<string, string>) =>
    runtime.fetch(
      new Request("https://staff/" + path, {
        method: "POST",
        headers: { origin: standalone.STAFF_ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const issue = (path: string) => runtime.fetch(staff(path, "POST", owner));
  const bootstrap = await issue("bootstrap");
  const first = await post("invitations/accept", {
    ...(await bootstrap.json<{ token: string }>()),
    name: "Ada",
    password: "the mountain trail",
  });
  expect(first.ok).toBe(true);
  const link = await issue("password-resets");
  expect(link.headers.get("Cache-Control")).toBe("no-store");
  const login = { ...owner, password: "the coastal path" };
  const reset = await post("password-resets/complete", {
    ...(await link.json<{ token: string }>()),
    ...login,
  });
  expect(reset.status).toBe(204);
  expect(await (await post("session", login)).json()).toEqual(await first.json());
  expect((await issue("bootstrap")).status).toBe(409);
});

it.each(["bootstrap", "password-resets"])(
  "rejects a browser using the deployment credential for %s",
  async (path) => {
    const { runtime } = await start(standalone);
    const request = staff(path, "POST", owner);
    request.headers.set("Origin", standalone.STAFF_ORIGIN);
    expect((await runtime.fetch(request)).status).toBe(401);
  },
);

it("rejects cross-origin sign-in while keeping CLI access available", async () => {
  const { runtime } = await start(standalone);
  const attempt = new Request("https://staff/session", {
    method: "POST",
    headers: { origin: "https://site", "Content-Type": "application/json" },
    body: JSON.stringify({ ...owner, password: "the mountain trail" }),
  });
  expect((await runtime.fetch(attempt)).status).toBe(403);
  expect((await runtime.fetch(staff("submissions"))).status).toBe(200);
});

it("serves Studio only on its own hostname, separate from the public site", async () => {
  const { runtime, binding } = await start(standalone);
  const home = new Request("https://staff/studio/");
  expect((await runtime.fetch(home)).headers.get("content-type")).toMatch(/^text\/html/);
  expect((await binding.fetch(home)).status).toBe(404);
  expect((await runtime.fetch(new Request("https://site/studio/"))).status).toBe(403);
  expect((await runtime.fetch(staff("projects/walks/staff/studio/"))).status).toBe(404);
});

it("refuses a rebound hostname on the local Studio port", async () => {
  const runtime = new Runtime(createExecutionContext(), {
    ...defaults,
    STAFF_PROJECT: "local",
    STAFF_SECRET: crypto.randomUUID(),
  });
  expect((await runtime.fetch(new Request("http://127.0.0.1:4001/studio/"))).status).toBe(200);
  const request = new Request("http://site.example:4001/session", {
    method: "POST",
    headers: { origin: "http://site.example:4001" },
  });
  expect((await runtime.fetch(request)).status).toBe(403);
});

it("keeps accounts and Studio on the control plane for managed projects", async () => {
  const { runtime } = await start();
  expect((await runtime.fetch(staff("bootstrap", "POST", owner))).status).toBe(404);
  expect((await runtime.fetch(staff("password-resets", "POST", owner))).status).toBe(404);
  expect((await runtime.fetch(staff("studio/"))).status).toBe(404);
  expect((await runtime.fetch(new Request("https://staff/session"))).status).toBe(401);
});

it("rechecks the delegated staff permissions before executing managed module requests", async () => {
  const { runtime } = await start();
  function read(path: string) {
    const request = staff(path);
    request.headers.set("X-Pakshi-Staff", "coordinator");
    request.headers.set("X-Pakshi-Permissions", JSON.stringify(["inbox.read"]));
    return runtime.fetch(request);
  }
  expect((await read("submissions")).status).toBe(200);
  expect((await read("forms/enquiry/draft")).status).toBe(403);
});

it("rejects invalid inbox filters and empty changes", async () => {
  const { runtime } = await start();
  expect((await runtime.fetch(staff("inbox?status=unknown"))).status).toBe(400);
  expect((await runtime.fetch(staff("inbox?cursor=invalid"))).status).toBe(400);
  expect((await runtime.fetch(staff("inbox/missing", "PATCH", {}))).status).toBe(400);
  expect((await runtime.fetch(staff("inbox/missing", "PATCH", { read: true }))).status).toBe(404);
});

it("fails closed if the host omitted the staff credential", async () => {
  const runtime = new Runtime(createExecutionContext(), {
    DB: env.DB,
    JOBS: defaults.JOBS,
    CONFIG: { forms: config },
    RUN_ID: "walks",
    MODE: "production",
  });
  const request = new Request("https://staff/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer undefined" },
  });
  expect((await runtime.fetch(request)).status).toBe(401);
});

const withNotifications = { forms: { ...config, notify: "duty" } };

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
  const { runtime, site, context } = await start({
    ...production,
    EMAIL: {
      async send(message) {
        messages.push(message);
        return { messageId: "sent" };
      },
    },
  });
  const saved = await site.submit("enquiry", input, await site.guest());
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
    CONFIG: { forms: { ...config, notify: "marketing" } },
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

it("retries a signed webhook with the same identifier without exposing file IDs or receiver errors", async ({
  onTestFinished,
}) => {
  const secret = "whsec_" + crypto.getRandomValues(new Uint8Array(32)).toBase64();
  const receiver = new Webhook(secret);
  const deliveries: Request[] = [];
  const endpoint = "https://receiver.example/forms";
  let available = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    deliveries.push(new Request(url, init));
    return available
      ? new Response(null, { status: 204 })
      : new Response("private detail", { status: 503 });
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const { site, runtime, context } = await start({
    ...withFiles,
    MODE: "production",
    CONFIG: { forms: { ...attachments, webhook: "crm" } },
    WEBHOOK_DESTINATION: "crm",
    WEBHOOK_URL: endpoint,
    WEBHOOK_SECRET: secret,
  });
  const guest = await site.guest();
  const file = await site.upload("enquiry", upload, photoRequest(), guest);
  if (file.status !== "uploaded") throw new Error(file.status);
  const submission = { ...input, answers: { photo: file.id } };
  const saved = await site.submit("enquiry", submission, guest);
  if (saved.status !== "accepted") throw new Error(saved.status);
  await waitOnExecutionContext(context);
  const status = async () => (await runtime.fetch(staff("submissions/" + saved.receipt))).json();
  expect(await status()).toMatchObject({
    webhook: { status: "pending", error: "Webhook receiver returned HTTP 503." },
  });
  const original = deliveries.shift();
  if (!original) throw new Error("No webhook");
  const body = await original.text();
  expect(original.url).toBe(endpoint);
  expect(original.redirect).toBe("manual");
  expect(body).not.toContain(file.id);
  expect(receiver.verify(body, Object.fromEntries(original.headers))).toMatchObject({
    type: "form.submitted",
    data: {
      form: "enquiry",
      receipt: saved.receipt,
      revision: 1,
      answers: { photo: "trail.png" },
      attachments: { photo: { filename: "trail.png", type: "image/png", size: photo.length } },
    },
  });
  available = true;
  vi.setSystemTime(Date.now() + 61_000);
  await runtime.scheduled();
  const retry = deliveries.shift();
  if (!retry) throw new Error("No redelivery");
  expect(retry.headers.get("webhook-id")).toBe(original.headers.get("webhook-id"));
  expect(await retry.text()).toBe(body);
  expect(await status()).toMatchObject({ webhook: { status: "sent", error: null } });
});
