import { createHmac } from "node:crypto";

import { defineSite, field } from "pakshi";
import { expect, it, onTestFinished, vi } from "vitest";

import { openSite } from "./support/site-worker.ts";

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

/** The site online, and a service that gives this answer. */
function openWith(answer: () => Promise<Response>) {
  const asked: Request[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    asked.push(new Request(url, init));
    return answer();
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const { handle } = openSite(site, { isOnline: true });
  return { asked, send: () => handle("provider:webhooks.crm", message) };
}

it("signs a message as Standard Webhooks says, and follows it nowhere", async () => {
  const { asked, send } = openWith(async () => new Response(null, { status: 204 }));
  expect(await send()).toEqual({ ok: { status: 204, answer: "", problem: null, after: null } });
  const [request] = asked;
  const body = (await request?.text()) ?? "";
  expect(JSON.parse(body)).toMatchObject({
    type: "visit.asked",
    timestamp: "2027-03-04T09:00:00.000Z",
    data: { person: "Asha", at: "2027-03-05T09:00:00.000Z" },
  });
  const { headers, redirect, url } = request ?? new Request(address);
  expect([url, redirect, headers.get("webhook-id")]).toEqual([address, "manual", "msg_1"]);
  const signed = `msg_1.${headers.get("webhook-timestamp")}.${body}`;
  const signature = createHmac("sha256", "sms-1").update(signed).digest("base64");
  expect(headers.get("webhook-signature")).toBe(`v1,${signature}`);
});

it("says what a service answered, how long it wants to be left alone, and why there is no answer", async () => {
  const busy = openWith(
    async () => new Response("x".repeat(5000), { status: 503, headers: { "Retry-After": "120" } }),
  );
  expect(await busy.send()).toEqual({
    ok: { status: 503, answer: "x".repeat(300), problem: null, after: 120 },
  });
  const gone = openWith(() => Promise.reject(new Error("The connection was lost.")));
  expect(await gone.send()).toEqual({
    ok: { status: null, answer: "", problem: "The connection was lost.", after: null },
  });
});
