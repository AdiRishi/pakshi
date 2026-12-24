import email from "@pakshi/email-runtime";
import forms from "@pakshi/forms-runtime";
import type { FormDefinition, UploadInput } from "@repo/forms-contract";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";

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

const defaults = {
  DB: env.DB,
  FILES: env.FILES,
  LIMITER: env.LIMITER,
  IMAGES: env.IMAGES,
  MODULE_SECRET: "one long secret for each environment",
  JOBS: memoryQueue().queue,
  CONFIG: {
    modules: [
      { id: "email", runtime: "@pakshi/email-runtime", options: {} },
      {
        id: "forms",
        runtime: "@pakshi/forms-runtime",
        options: { definitions: { enquiry: { ...enquiry } } },
      },
    ],
  },
  RUN_ID: "walks",
  STAFF_TOKEN: "test-staff",
  MODE: "simulated",
};
const credential = { Authorization: "Bearer test-staff" };

async function start(bindings: ConstructorParameters<typeof Runtime>[1] = defaults) {
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  await setUp(runtime, bindings);
  const binding = new SiteApi(context, bindings);
  return { runtime, binding, site: siteClient(binding) };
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

it("shows a visitor's request and file only to staff who may read the inbox", async () => {
  const { runtime, binding, site } = await start();
  const guest = await site.guest();
  const body = new Request("https://site/upload", { method: "POST", body: photo });
  const file = await site.upload("enquiry", upload, body, guest);
  if (file.status !== "uploaded") throw new Error(file.status);
  const answers = { places: 5, photo: file.id };
  const saved = await site.submit("enquiry", { ...input, answers }, guest);
  if (saved.status !== "accepted") throw new Error(saved.status);

  const path = `https://staff/api/forms/attachment?receipt=${saved.receipt}&question=photo`;
  const request = (permission: string) =>
    new Request(path, {
      headers: {
        ...credential,
        "X-Pakshi-Staff": "coordinator",
        "X-Pakshi-Permissions": JSON.stringify([permission]),
      },
    });
  expect((await runtime.fetch(new Request(path))).status).toBe(401);
  expect((await runtime.fetch(request("forms.edit"))).status).toBe(403);
  expect(await (await runtime.fetch(request("forms.inbox.read"))).bytes()).toEqual(photo);

  expect((await binding.fetch(request("forms.inbox.read"))).status).toBe(404);
  await expect(site.invoke("forms", "inbox", {})).rejects.toThrow("no forms.inbox operation");
});

/** How many rows the whole database holds. */
async function countRows() {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB '_cf*'",
  ).all<{ name: string }>();
  const counts = results.map(({ name }) => `(SELECT count(*) FROM "${name}")`);
  return env.DB.prepare(`SELECT ${counts.join(" + ")} AS total`).first<number>("total");
}

it("recognises a guest again, and saves nothing for one who only looks", async () => {
  const { site } = await start();
  const before = await countRows();
  const guest = await site.guest();
  const other = await site.guest("kim");
  expect(await site.guest(guest)).toBe(guest);
  expect(new Set([guest, other, "kim"]).size).toBe(3);
  expect(await countRows()).toBe(before);

  for (const invalid of [undefined, "kim"])
    expect(await site.submit("enquiry", input, invalid)).toEqual({ status: "forbidden" });
  const accepted = await site.submit("enquiry", input, guest);
  expect(accepted).toMatchObject({ status: "accepted" });
  const restarted = await start();
  expect(await restarted.site.submit("enquiry", input, guest)).toEqual(accepted);
  expect(await restarted.site.submit("enquiry", input, other)).toEqual({ status: "forbidden" });
});

const standalone = {
  ...defaults,
  STAFF_ORIGIN: "https://staff",
  STAFF_PROJECT: "walks",
  STAFF_SECRET: crypto.randomUUID(),
};

it("lets the first standalone owner join and read the inbox", async () => {
  const { runtime, site } = await start(standalone);
  await site.submit("enquiry", input, await site.guest());
  const post = (path: string, body: JsonObject, headers: Record<string, string>) =>
    runtime.fetch(
      new Request("https://staff/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const browser = { origin: standalone.STAFF_ORIGIN };
  const bootstrap = await post("bootstrap", { email: "ada@walks.example" }, credential);
  const { token } = await bootstrap.json<{ token: string }>();
  const owner = { token, name: "Ada", password: "the mountain trail" };
  const accepted = await post("invitations/accept", owner, browser);
  const cookie = accepted.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect((await post("api/forms/inbox", {}, browser)).status).toBe(401);
  const inbox = await post("api/forms/inbox", {}, { ...browser, cookie });
  expect(await inbox.json()).toMatchObject({ items: [{ form: "enquiry" }] });
});

it("answers staff only on Studio's own address", async () => {
  const { runtime } = await start(standalone);
  const status = async (host: Runtime, address: string) =>
    (await host.fetch(new Request(address))).status;
  expect(await status(runtime, "https://staff/studio/")).toBe(200);
  expect(await status(runtime, "https://site/studio/")).toBe(403);

  const { STAFF_ORIGIN: _, ...settings } = standalone;
  const local = new Runtime(createExecutionContext(), { ...settings, STAFF_PROJECT: "local" });
  expect(await status(local, "http://127.0.0.1:4001/studio/")).toBe(200);
  // Another website can point its own hostname at this computer.
  expect(await status(local, "http://site.example:4001/studio/")).toBe(403);
});

it.each([
  { missing: "STAFF_TOKEN", token: "undefined", status: 401 },
  { missing: "MODULE_SECRET", token: "test-staff", status: 400 },
] as const)("stays closed if the host leaves out $missing", async ({ missing, token, status }) => {
  const runtime = new Runtime(createExecutionContext(), { ...defaults, [missing]: undefined });
  const request = new Request("https://staff/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
  });
  expect((await runtime.fetch(request)).status).toBe(status);
});
