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

await test("a coordinator confirms one offered date for the booking they reviewed", async () => {
  const saved: Changes[] = [];
  const open = {
    async update(_id: string, change: Changes) {
      saved.push(change);
      return { status: "saved" as const, record: booking };
    },
  };
  assert.equal((await confirmBooking(open, booking, "2027-01-06")).status, "refused");
  const confirmed = { ...booking, confirmedDate: "2027-01-05" };
  assert.equal((await confirmBooking(open, confirmed, "2027-01-08")).status, "refused");
  assert.deepEqual(saved, []);
  assert.equal((await confirmBooking(open, booking, "2027-01-08")).status, "done");
  assert.deepEqual(saved, [{ ifVersion: "seen", changes: { confirmedDate: "2027-01-08" } }]);
});
