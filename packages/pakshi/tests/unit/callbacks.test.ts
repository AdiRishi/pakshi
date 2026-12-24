import assert from "node:assert/strict";
import { test } from "node:test";

import { action, collection, date, datetime, defineSite, on, schedule, text } from "pakshi";
import { runSiteCall, type RuntimeBinding } from "pakshi/server";

const seen: object[] = [];
const config = defineSite(
  {
    collections: {
      bookings: collection({
        fields: { contact: text({ required: true }), visit: datetime(), confirmed: date() },
      }),
    },
    modules: {},
    timeZone: "Europe/London",
  },
  [
    on("checkout.paid", ({ checkout, deliveryId, attempt }) => {
      seen.push({ checkout, deliveryId, attempt });
    }),
    on("visitor.deleted", ({ visitor, deliveryId }) => {
      seen.push({ visitor, deliveryId });
    }),
    schedule({
      name: "weekly",
      cron: "0 9 * * MON",
      run({ scheduledAt, manual, timeZone }) {
        seen.push({ scheduledAt, manual, timeZone });
      },
    }),
    action("bookings", "confirm", {
      label: "Confirm",
      input: { at: datetime({ required: true }) },
      run({ record, staff, input }) {
        seen.push({ visit: record.visit, staff: staff.id, at: input.at });
        if (!staff.owner) return { status: "refused", message: "Ask the owner." };
      },
    }),
  ],
);

const env = {
  PAKSHI_RELEASE: "build:4",
  PAKSHI: {
    invoke: async () => null,
    request: async () => new Response(null, { status: 404 }),
  } satisfies RuntimeBinding,
};
const at = "2027-01-04T09:00:00.000Z";

await test("each handler gets what the Runtime sent, with dates restored", async () => {
  const items = [{ offer: "walk", quantity: 1 }];
  const checkout = { id: "c1", items, recipientId: "mara", resources: ["harbour"] };
  await runSiteCall(config, env, {
    handler: "event:checkout.paid",
    input: { id: "job-1", attempt: 2, payload: checkout },
  });
  await runSiteCall(config, env, {
    handler: "event:visitor.deleted",
    input: { id: "job-3", attempt: 1, payload: { id: "mara" } },
  });
  await runSiteCall(config, env, {
    handler: "schedule:weekly",
    input: { id: "job-2", attempt: 1, scheduledAt: at, manual: false, timeZone: "Europe/London" },
  });
  const act = (owner: boolean) =>
    runSiteCall(config, env, {
      handler: "action:bookings.confirm",
      release: "build:4",
      input: {
        staff: { id: "priya", email: null, owner },
        record: {
          id: "one",
          version: "v1",
          createdAt: at,
          updatedAt: at,
          contact: "sam@example.com",
          visit: at,
        },
        input: { at },
      },
    });
  assert.deepEqual(await act(false), { status: "refused", message: "Ask the owner." });
  assert.deepEqual(await act(true), { status: "done" });
  assert.deepEqual(seen, [
    { checkout, deliveryId: "job-1", attempt: 2 },
    { visitor: { id: "mara" }, deliveryId: "job-3" },
    { scheduledAt: new Date(at), manual: false, timeZone: "Europe/London" },
    { visit: new Date(at), staff: "priya", at: new Date(at) },
    { visit: new Date(at), staff: "priya", at: new Date(at) },
  ]);
});

await test("a call for another release or an unknown handler is refused", async () => {
  const call = { handler: "event:checkout.paid", input: null };
  await assert.rejects(runSiteCall(config, env, { ...call, release: "build:5" }), /changed/u);
  await assert.rejects(runSiteCall(config, env, { ...call, handler: "event:gone" }), /event:gone/u);
});

await test("a schedule follows the site's time zone unless it names its own", () => {
  const cron = "0 9 * * MON";
  const zones = defineSite({ timeZone: "Pacific/Auckland" }, [
    schedule({ name: "local", cron, run() {} }),
    schedule({ name: "head-office", cron, timeZone: "UTC", run() {} }),
  ]).callbacks.map((callback) => callback.schedule?.timeZone);
  assert.deepEqual(zones, ["Pacific/Auckland", "UTC"]);
  assert.throws(
    () => defineSite({}, [schedule({ name: "local", cron, run() {} })]),
    /The schedule local needs a time zone/u,
  );
});

await test("mistakes in the configuration explain themselves", () => {
  const walks = collection({ publishing: true, fields: { title: text() } });
  assert.throws(() => defineSite({ collections: { walks }, modules: {} }), /Add content\(\)/u);
  assert.throws(
    () =>
      defineSite({ modules: {} }, [action("bookings", "confirm", { label: "Confirm", run() {} })]),
    /bookings is not in this site's records/u,
  );
});
