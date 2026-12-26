import { createHmac } from "node:crypto";

import { defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { endHandlers, startHandlers } from "pakshi/worker";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A hall",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { visits: records({ fields: { person: field.text(), at: field.datetime() } }) },
  secrets: ["DOOR_KEY", "PRINTER_KEY"],
});

let isJammed = true;
const printed: unknown[] = [];
startHandlers("doors.ts");
site.webhook("door", {
  signedWith: { secret: "DOOR_KEY", as: "standard" },
  input: { person: field.text(), at: field.datetime() },
  async run({ input }) {
    await site.system.data.visits.create(input);
  },
});
site.webhook("printer", {
  signedWith: { secret: "PRINTER_KEY", as: { header: "X-Printer-Signature", hmac: "sha1" } },
  once: { field: "job.number" },
  run({ body, headers, eventId }) {
    printed.push([body, headers.get("X-Printer-Event"), eventId]);
    if (isJammed) throw new Error("The paper is stuck.");
  },
});
endHandlers("doors.ts");

const key = Buffer.from("a key of the door");
const local = await startTestSite(site, {
  secrets: {
    DOOR_KEY: `whsec_${Buffer.from("the next key").toString("base64")} whsec_${key.toString("base64")}`,
  },
});
afterAll(() => local.stop());

const text = '{"person":"Asha","at":"2027-03-04T09:00:00Z"}';
const send = async (
  {
    body = text,
    id = "msg_1",
    at = Date.now(),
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
  expect(await send({ at: Date.now() - 6 * 60_000 })).toBe(400);
  expect(await send({ body: JSON.stringify({ person: "a".repeat(300_000) }) })).toBe(413);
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
    [body, "done", expect.any(String)],
    [body, "done", expect.any(String)],
  ]);
});
