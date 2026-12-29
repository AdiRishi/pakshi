import { createHmac } from "node:crypto";

import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { endHandlers, startHandlers } from "pakshi/worker";
import { afterAll, assert, expect, it } from "vitest";

const site = defineSite({
  name: "A hall",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    visits: records({ fields: { person: field.text(), at: field.datetime() } }),
    arrivals: records({ fields: { parcel: field.text() } }),
  },
  secrets: ["DOOR_KEY", "DOOR_KEY_NEW", "PRINTER_KEY", "GITHUB_KEY", "SHOPIFY_KEY"],
});

let isJammed = true;
const printed: { body: unknown; header: string | null; eventId: string }[] = [];
startHandlers("doors.ts");
site.webhook("door", {
  signedWith: { secret: ["DOOR_KEY_NEW", "DOOR_KEY"], as: "standard" },
  input: { person: field.text(), at: field.datetime() },
  async run({ input }) {
    await site.system.data.visits.create(input);
  },
});
const bookings: { person: string; at: Date }[] = [];
site.webhook("booked", {
  signedWith: { secret: "DOOR_KEY", as: "standard" },
  input: { person: field.text(), at: field.datetime() },
  run: ({ input }) => void bookings.push(input),
});
const parcels = ["rice", "wheat"];
site.webhook("arrived", {
  signedWith: { secret: "DOOR_KEY", as: "standard" },
  input: { parcel: field.select({ options: parcels }) },
  async run({ input }) {
    await site.system.data.arrivals.create(input);
  },
});
site.webhook("printer", {
  signedWith: { secret: "PRINTER_KEY", as: { header: "X-Printer-Signature", hmac: "sha1" } },
  once: { field: "job.number" },
  run({ body, headers, eventId }) {
    printed.push({ body, header: headers.get("X-Printer-Event"), eventId });
    if (isJammed) throw new Error("The paper is stuck.");
  },
});
const issues: unknown[] = [];
site.webhook("github", {
  signedWith: { secret: "GITHUB_KEY", as: "github" },
  input: {
    action: field.text(),
    issue: field.group({ fields: { number: field.number(), title: field.text() } }),
    repository: field.group({ fields: { full_name: field.text() } }),
  },
  run: ({ input }) => void issues.push(input),
});
const orders: unknown[] = [];
site.webhook("shopify", {
  signedWith: { secret: "SHOPIFY_KEY", as: { header: "X-Shopify-Hmac-Sha256", hmac: "sha256" } },
  once: { header: "X-Shopify-Webhook-Id" },
  input: {
    id: field.text(),
    financial_status: field.text(),
    line_items: field.list({ fields: { title: field.text(), quantity: field.number() } }),
  },
  run: ({ input }) => void orders.push(input),
});
endHandlers("doors.ts");

const key = Buffer.from("a key of the door");
const local = await startTestSite(site, {
  secrets: { DOOR_KEY: `whsec_${key.toString("base64")}` },
});
afterAll(() => local.stop());

const text = '{"person":"Asha","at":"2027-03-04T09:00:00Z"}';
const send = async (
  {
    body = text,
    id = "msg_1",
    at = site.now().getTime(),
    by = key,
  }: { body?: string; id?: string; at?: number; by?: Buffer } = {},
  name = "door",
) => {
  const seconds = String(Math.floor(at / 1000));
  const signature = createHmac("sha256", by).update(`${id}.${seconds}.${body}`).digest("base64");
  const visitor = await local.visitor();
  const answer = await visitor.fetch(`/pakshi/hooks/${name}`, {
    method: "POST",
    body,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": seconds,
      "webhook-signature": `v1,${signature}`,
    },
  });
  // What the answer left for later is done after anything that a visitor runs.
  await visitor.run(async () => {});
  return answer.status;
};
const visits = async () => (await local.visitor()).run(() => site.system.data.visits.all());

it("saves a message of its sender a single time, and nothing that is forged, old or too long", async () => {
  expect(await send({ by: Buffer.from("another key") })).toBe(400);
  expect(await send({ at: site.now().getTime() - 6 * 60_000 })).toBe(400);
  expect(await send({ body: JSON.stringify({ person: "a".repeat(1_100_000) }) })).toBe(413);
  expect(await send({}, "window")).toBe(404);
  expect(await visits()).toEqual([]);

  expect(await send()).toBe(204);
  expect(await send()).toBe(204);
  expect(await visits()).toMatchObject([{ person: "Asha", at: new Date("2027-03-04T09:00:00Z") }]);
  expect(await send({ id: "msg_2" })).toBe(204);
  expect(await visits()).toHaveLength(2);
});

it("runs the handler again if it fails, with exactly what was sent", async () => {
  const body = { job: { number: 7 }, paper: { $date: "tomorrow" } };
  await local.webhook("printer", body, { headers: { "X-Printer-Event": "done" } });
  isJammed = false;
  await local.advance("1 hour");
  await local.webhook("printer", body);
  expect(printed).toEqual([
    { body, header: "done", eventId: expect.any(String) },
    { body, header: "done", eventId: printed[0]?.eventId },
  ]);
});

it("decodes an issue opened on GitHub", async () => {
  // Cut from https://docs.github.com/en/webhooks/webhook-events-and-payloads#issues
  await local.webhook("github", {
    action: "opened",
    issue: { url: "https://api.github.com/…", number: 1347, title: "Found a bug", user: { id: 1 } },
    repository: { id: 1296269, full_name: "octocat/Hello-World", owner: { login: "octocat" } },
    sender: { login: "octocat", id: 1 },
  });
  expect(issues).toEqual([
    {
      action: "opened",
      issue: { number: 1347, title: "Found a bug" },
      repository: { full_name: "octocat/Hello-World" },
    },
  ]);
});

it("keeps Shopify order and line IDs precise across payment updates", async () => {
  // Cut from https://shopify.dev/docs/api/webhooks, topic orders/updated. Node would round the ID.
  const sign = (body: string) =>
    createHmac("sha256", "test-SHOPIFY_KEY").update(body).digest("base64");
  const visitor = await local.visitor();
  for (const [index, status] of ["pending", "paid"].entries()) {
    const body = `\uFEFF{"id":820982911946154508,"email":"jon@example.com","financial_status":"${status}",
      "line_items":[{"id":866550311766439020,"title":"IPod Nano - 8GB","quantity":1,"grams":567}]}`;
    const answer = await visitor.fetch("/pakshi/hooks/shopify", {
      method: "POST",
      body,
      headers: {
        "X-Shopify-Hmac-Sha256": sign(body),
        "X-Shopify-Webhook-Id": `b54557e4-${index}`,
      },
    });
    expect(answer.status).toBe(204);
  }
  await visitor.run(async () => {});
  expect(orders).toMatchObject([
    { id: "820982911946154508", financial_status: "pending" },
    {
      financial_status: "paid",
      line_items: [{ id: "866550311766439020", title: "IPod Nano - 8GB", quantity: 1 }],
    },
  ]);
});

it("tells the sender what is wrong with a message, and takes it when it comes again", async () => {
  const book = (at: string) => local.webhook("booked", { person: "Mira", at }, { id: "msg_3" });
  await expect(book("tomorrow")).rejects.toThrow("at");
  expect(bookings).toEqual([]);
  await book("2027-03-05T09:00:00Z");
  expect(bookings).toEqual([{ person: "Mira", at: new Date("2027-03-05T09:00:00Z") }]);
});

it("records one arrival when staff recover a rejected shipment and the sender retries", async () => {
  const runtime = connectToRuntime({
    address: "http://127.0.0.1",
    send: (request) => env.RUNTIME.fetch(request),
    leave: async () => null,
  });
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const failedIds = async () =>
    (await staff.call("attention.list", {})).flatMap(({ failedJobs }) => failedJobs?.ids ?? []);
  const ship = () => send({ id: "msg_tea", body: '{"parcel":"tea"}' }, "arrived");
  const visitor = await local.visitor();
  const arrivals = () => visitor.run(() => site.system.data.arrivals.all());
  const before = await failedIds();
  expect(await ship()).toBe(422);
  const shipment = (await failedIds()).find((id) => !before.includes(id));
  assert.isDefined(shipment);

  parcels.push("tea");
  await staff.call("jobs.run_again", { ids: [shipment] });
  await visitor.run(async () => {});
  expect(await arrivals()).toMatchObject([{ parcel: "tea" }]);

  expect(await ship()).toBe(204);
  expect(await arrivals()).toMatchObject([{ parcel: "tea" }]);
});
