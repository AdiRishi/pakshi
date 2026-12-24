import assert from "node:assert/strict";
import { test } from "node:test";

import { confirmBooking } from "../src/confirm-booking.ts";

type Changes = Parameters<Parameters<typeof confirmBooking>[0]["update"]>[1];

const booking = {
  id: "one",
  version: "seen",
  createdAt: new Date(0),
  updatedAt: new Date(0),
  contact: "sam@example.com",
  places: 5,
  requestedDates: ["2027-01-05", "2027-01-08"],
  requestedBy: "sam",
  request: "form-1",
};

function records(status: "saved" | "conflict") {
  const saved: Changes[] = [];
  return {
    saved,
    async update(_id: string, change: Changes) {
      saved.push(change);
      return status === "saved" ? { status, record: booking } : { status };
    },
  };
}

await test("a coordinator confirms an offered date for the booking they reviewed", async () => {
  const open = records("saved");
  assert.deepEqual(await confirmBooking(open, booking, "2027-01-08"), {
    status: "done",
    message: "Confirmed for Friday, 8 January 2027.",
  });
  assert.deepEqual(open.saved, [{ ifVersion: "seen", changes: { confirmedDate: "2027-01-08" } }]);
});

await test("a date the group never offered, or a second date, changes nothing", async () => {
  const open = records("saved");
  const other = await confirmBooking(open, booking, "2027-01-06");
  assert.equal(other.status, "refused");
  assert.match(other.message, /offered Tuesday,? 5 January 2027/u);
  const confirmed = { ...booking, confirmedDate: "2027-01-05" };
  assert.match((await confirmBooking(open, confirmed, "2027-01-08")).message, /Tuesday/u);
  assert.deepEqual(open.saved, []);
});

await test("a booking changed since the coordinator read it asks for another look", async () => {
  const stale = await confirmBooking(records("conflict"), booking, "2027-01-08");
  assert.match(stale.message, /Reload/u);
});
