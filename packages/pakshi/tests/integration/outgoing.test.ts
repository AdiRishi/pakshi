import { createHmac } from "node:crypto";

import { defineSite, field } from "pakshi";
import { assert, expect, it } from "vitest";

import { withService } from "../support/service.ts";
import { openSite } from "../support/site-worker.ts";

const site = defineSite({
  name: "A school",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {},
  events: { "visit.asked": { person: field.text(), at: field.datetime() } },
  secrets: ["SMS_KEY"],
  webhooks: { crm: { secret: "SMS_KEY", events: ["visit.asked"] } },
});
const address = "https://crm.example/hooks?key=1";
const message = {
  id: "msg_1",
  event: "visit.asked",
  at: Date.UTC(2027, 2, 4, 9),
  data: { person: "Asha", at: { $date: "2027-03-05T09:00:00.000Z" }, eventId: "e1" },
  address,
};

function send(receive: (request: Request) => Promise<Response>) {
  const { handle } = openSite(site, { isOnline: true });
  return withService(receive, () => handle("provider:webhooks.crm", message));
}

it("signs a message as Standard Webhooks says, and follows it nowhere", async () => {
  const received: Request[] = [];
  const result = await send(async (request) => {
    received.push(request);
    return new Response(null, { status: 204 });
  });
  expect(result).toEqual({ ok: { status: 204, answer: "", problem: null, after: null } });
  const [request] = received;
  assert.isDefined(request);
  const body = await request.text();
  expect(JSON.parse(body)).toMatchObject({
    type: "visit.asked",
    timestamp: "2027-03-04T09:00:00.000Z",
    data: { person: "Asha", at: "2027-03-05T09:00:00.000Z" },
  });
  const { headers, redirect, url } = request;
  expect([url, redirect, headers.get("webhook-id")]).toEqual([address, "manual", "msg_1"]);
  const signed = `msg_1.${headers.get("webhook-timestamp")}.${body}`;
  const signature = createHmac("sha256", "sms-1").update(signed).digest("base64");
  expect(headers.get("webhook-signature")).toBe(`v1,${signature}`);
});

it("keeps a short preview and the receiver's retry delay after an outage", async () => {
  const busy = await send(
    async () => new Response("x".repeat(5000), { status: 503, headers: { "Retry-After": "120" } }),
  );
  expect(busy).toEqual({
    ok: { status: 503, answer: "x".repeat(300), problem: null, after: 120 },
  });
});

it("reports a lost connection without inventing an HTTP status or a retry delay", async () => {
  const gone = await send(() => Promise.reject(new Error("The connection was lost.")));
  expect(gone).toEqual({
    ok: { status: null, answer: "", problem: "The connection was lost.", after: null },
  });
});
