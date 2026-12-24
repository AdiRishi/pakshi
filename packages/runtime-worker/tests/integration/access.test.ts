import email from "@pakshi/email-runtime";
import forms from "@pakshi/forms-runtime";
import type { FormDefinition, UploadInput } from "@repo/forms-contract";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
    }
  }
}

beforeAll(() => {
  install(email);
  install(forms);
});

const enquiry: FormDefinition = {
  controls: ["integer", "file"],
  required: { places: "integer" },
  initialQuestions: [
    { id: "places", label: "How many places?", control: "integer" },
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: 1024 },
  ],
};

const release = (options: JsonObject = {}) => ({
  modules: [
    { id: "email", runtime: "@pakshi/email-runtime", options: {} },
    {
      id: "forms",
      runtime: "@pakshi/forms-runtime",
      options: { definitions: { enquiry: { ...enquiry } }, ...options },
    },
  ],
});

const defaults = {
  DB: env.DB,
  FILES: env.FILES,
  LIMITER: env.LIMITER,
  IMAGES: env.IMAGES,
  JOBS: memoryQueue().queue,
  CONFIG: release(),
  RUN_ID: "walks",
  STAFF_TOKEN: "test-staff",
  MODE: "simulated",
};

const credential = { Authorization: "Bearer test-staff", "Content-Type": "application/json" };

function staff(path: string, method = "GET", body?: { email: string }) {
  return new Request(`https://staff/${path}`, {
    method,
    headers: credential,
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** A module's staff operation, as the operator or as a member with these permissions. */
function call(path: string, input: JsonObject | null = {}, permissions?: string[]) {
  return new Request(`https://staff/api/${path}`, {
    method: "POST",
    headers: { ...credential, ...(permissions && member(permissions)) },
    body: JSON.stringify(input),
  });
}

const member = (permissions: string[]) => ({
  "X-Pakshi-Staff": "coordinator",
  "X-Pakshi-Permissions": JSON.stringify(permissions),
});

async function start(bindings: ConstructorParameters<typeof Runtime>[1] = defaults) {
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const initialize = await runtime.fetch(staff("initialize", "POST"));
  expect(await initialize.text()).toBe(bindings.RUN_ID);
  const binding = new SiteApi(context, bindings);
  return { runtime, context, binding, site: siteClient(binding) };
}
type Site = Awaited<ReturnType<typeof start>>["site"];

const input = { revision: 1, idempotencyKey: "first", answers: { places: 5 } };

async function submit(site: Site, answers: Record<string, string | number> = input.answers) {
  const saved = await site.submit("enquiry", { ...input, answers }, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  return saved.receipt;
}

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

it("rejects unauthorized uploads and malformed metadata before reading the file", async () => {
  const { site } = await start();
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
  for (const guest of [undefined, crypto.randomUUID()])
    expect(await site.upload("enquiry", upload, unread(), guest)).toEqual({ status: "forbidden" });
  const guest = await site.guest();
  expect(
    await site.upload("enquiry", { ...upload, filename: "../trail.png" }, unread(), guest),
  ).toEqual({ status: "invalid", errors: { form: "file" } });
  expect(read).toBe(false);
  expect(await site.upload("enquiry", upload, unread(), guest)).toMatchObject({
    status: "uploaded",
  });
});

it("lets only staff who read the inbox download a visitor's file", async () => {
  const { runtime, site, binding } = await start();
  const guest = await site.guest();
  const request = new Request("https://site/upload", { method: "POST", body: photo });
  const file = await site.upload("enquiry", upload, request, guest);
  if (file.status !== "uploaded") throw new Error(file.status);
  const answers = { places: 5, photo: file.id };
  const saved = await site.submit("enquiry", { ...input, answers }, guest);
  if (saved.status !== "accepted") throw new Error(saved.status);
  const path = `api/forms/attachment?receipt=${saved.receipt}&question=photo`;
  expect((await binding.fetch(staff(path))).status).toBe(404);
  expect((await runtime.fetch(new Request(`https://staff/${path}`))).status).toBe(401);
  const as = (...permissions: string[]) =>
    runtime.fetch(
      new Request(`https://staff/${path}`, { headers: { ...credential, ...member(permissions) } }),
    );
  expect((await as("forms.edit", "content.edit")).status).toBe(403);
  const download = await as("forms.inbox.read");
  expect(download.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await download.bytes()).toEqual(photo);
});

it("requires a credential issued by this Runtime, and knows it again after a restart", async () => {
  const { site } = await start();
  const stale = crypto.randomUUID();
  expect(await site.submit("enquiry", input, stale)).toEqual({ status: "forbidden" });
  const guest = await site.guest(stale);
  const accepted = await site.submit("enquiry", input, guest);
  expect(accepted).toMatchObject({ status: "accepted" });
  const restarted = await start();
  expect(await restarted.site.guest(guest)).toBe(guest);
  expect(await restarted.site.submit("enquiry", input, guest)).toEqual(accepted);
});

it("keeps the staff inbox off the Site Worker binding even with a staff token", async () => {
  const { runtime, binding } = await start();
  expect((await runtime.fetch(call("forms/inbox"))).status).toBe(200);
  expect((await binding.fetch(call("forms/inbox"))).status).toBe(404);
  await expect(siteClient(binding).invoke("forms", "inbox", {})).rejects.toThrow(
    "This site has no forms.inbox operation.",
  );
});

it("checks each operation against the member's own permissions", async () => {
  const { runtime, site } = await start();
  const receipt = await submit(site);
  const status = async (path: string, body: JsonObject | null, ...permissions: string[]) =>
    (await runtime.fetch(call("forms/" + path, body, permissions))).status;
  expect(await status("inbox", {}, "forms.edit")).toBe(403);
  expect(await status("draft", { form: "enquiry" }, "forms.inbox.read")).toBe(403);
  expect(await status("delete", { receipt }, "forms.inbox.read", "forms.inbox.manage")).toBe(403);
  // Editors and inbox readers both need the list of forms.
  for (const permission of ["forms.edit", "forms.publish", "forms.inbox.read"])
    expect(await status("list", null, permission)).toBe(200);
  const badges = async (permission: string) => {
    const response = await runtime.fetch(call("studio/badges", null, [permission]));
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    return response.json();
  };
  expect(await badges("forms.inbox.read")).toEqual({ "/inbox": 1 });
  expect(await badges("forms.edit")).toEqual({});
});

const standalone = {
  ...defaults,
  CONFIG: { ...release(), timeZone: "Europe/London" },
  STAFF_ORIGIN: "https://staff",
  STAFF_PROJECT: "walks",
  STAFF_SECRET: crypto.randomUUID(),
};
const owner = { email: "ada@walks.example" };

it("lets the first standalone owner archive a submission in Studio", async () => {
  const { runtime, site } = await start(standalone);
  const receipt = await submit(site);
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
  expect(await accepted.json()).toMatchObject({
    project: "walks",
    timeZone: "Europe/London",
    owner: true,
    ...owner,
  });
  const cookie = accepted.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const post = (operation: string, body: JsonObject | null, origin = standalone.STAFF_ORIGIN) =>
    runtime.fetch(
      new Request("https://staff/api/forms/" + operation, {
        method: "POST",
        headers: { cookie, origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  expect(await (await post("list", null)).json()).toMatchObject([{ id: "enquiry", revision: 1 }]);
  expect((await post("mark", { receipt, archived: true }, "https://site")).status).toBe(403);
  expect(await (await post("mark", { receipt, archived: true })).json()).toEqual({ marked: true });
  expect(await (await post("inbox", {})).json()).toMatchObject({ unread: 0, items: [] });
  expect(await (await post("inbox", { status: "archived" })).json()).toMatchObject({
    items: [{ receipt, archived: true }],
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
  expect((await runtime.fetch(call("forms/inbox"))).status).toBe(200);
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

it("rejects invalid inbox filters and empty changes with a reason", async () => {
  const { runtime } = await start();
  for (const [path, body, reason] of [
    ["inbox", { status: "unknown" }, "status"],
    ["inbox", { cursor: "invalid" }, "cursor"],
    ["mark", { receipt: "missing" }, "2"],
  ] as const) {
    const response = await runtime.fetch(call("forms/" + path, body));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(reason);
  }
});

it("fails closed if the host omitted the staff credential", async () => {
  const { STAFF_TOKEN: _, ...bindings } = defaults;
  const runtime = new Runtime(createExecutionContext(), bindings);
  const request = new Request("https://staff/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer undefined" },
  });
  expect((await runtime.fetch(request)).status).toBe(401);
});

const production = {
  ...defaults,
  MODE: "production",
  CONFIG: release({ notify: "duty" }),
  PAKSHI_EMAIL_FROM: "alerts@walks.example",
  PAKSHI_FORMS_DUTY_EMAIL: "organiser@walks.example",
};

it.each([
  ["PAKSHI_EMAIL_FROM", { ...production, PAKSHI_EMAIL_FROM: "private-sender" }],
  ["PAKSHI_FORMS_DUTY_EMAIL", { ...production, PAKSHI_FORMS_DUTY_EMAIL: "" }],
])("stops initialization when %s is unusable, without repeating its value", async (name, env) => {
  const runtime = new Runtime(createExecutionContext(), env);
  const response = await runtime.fetch(staff("initialize", "POST"));
  expect(response.status).toBe(400);
  const message = await response.text();
  expect(message).toContain(`Set ${name} to`);
  expect(message).not.toContain("private-sender");
});

it("stops a release that starts to notify an address the operator has not set", async () => {
  const { PAKSHI_FORMS_DUTY_EMAIL: _, ...bindings } = production;
  const { runtime } = await start({
    ...bindings,
    CONFIG: release(),
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff",
    STAFF_SECRET: crypto.randomUUID(),
  });
  const response = await runtime.fetch(
    new Request("https://staff/schema/prepare", {
      method: "POST",
      headers: credential,
      body: JSON.stringify(release({ notify: "duty" })),
    }),
  );
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("Set PAKSHI_FORMS_DUTY_EMAIL to");
});

it("emails staff through the queue and shows the outcome in the inbox", async () => {
  const jobs = memoryQueue();
  const { runtime, site, context } = await start({
    ...defaults,
    JOBS: jobs.queue,
    CONFIG: release({ notify: "duty" }),
  });
  const receipt = await submit(site);
  await waitOnExecutionContext(context);
  const opened = async () => (await runtime.fetch(call("forms/open", { receipt }))).json();
  expect(await opened()).toMatchObject({ notification: { status: "pending" } });
  await jobs.deliver(runtime);
  expect(await opened()).toMatchObject({ notification: { status: "sent", attempts: 1 } });
  const sent = await runtime.fetch(call("email/testInbox", null));
  expect(await sent.json()).toMatchObject([{ text: expect.stringContaining(receipt) }]);
});
