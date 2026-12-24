import assert from "node:assert/strict";
import { test } from "node:test";

import { deletedContact, forgetVisitor } from "../src/forget-visitor.server.ts";

type Data = Parameters<typeof forgetVisitor>[0];

const details = { version: "1", createdAt: new Date(0), updatedAt: new Date(0) };
const journal = (id: string, listener: string) => ({ ...details, id, listener, walk: id });
const booking = (id: string, requestedBy: string) => ({
  ...details,
  id,
  requestedBy,
  request: id,
  contact: `${requestedBy}@example.com`,
  places: 5,
  requestedDates: ["2027-01-05"],
});

await test("a deleted visitor's journals go, and their bookings stay without an address", async () => {
  let journals = [journal("harbour", "sam"), journal("forest", "sam"), journal("harbour-2", "ida")];
  const bookings = [booking("one", "sam"), booking("two", "ida"), booking("three", "sam")];
  const records: Data = {
    journals: {
      list: async ({ where } = {}) => ({
        items: journals.filter(({ listener }) => listener === where?.listener).slice(0, 1),
        nextCursor: null,
      }),
      async delete(id) {
        journals = journals.filter((entry) => entry.id !== id);
        return { status: "deleted" };
      },
    },
    bookings: {
      async list({ where, cursor } = {}) {
        const found = bookings.filter(({ requestedBy }) => requestedBy === where?.requestedBy);
        const at = Number(cursor ?? 0);
        const more = at + 1 < found.length;
        return { items: found.slice(at, at + 1), nextCursor: more ? String(at + 1) : null };
      },
      async update(id, { changes }) {
        const found = bookings.find((entry) => entry.id === id);
        assert(found);
        Object.assign(found, changes);
        return { status: "saved", record: found };
      },
    },
  };
  for (let delivery = 0; delivery < 2; delivery++) await forgetVisitor(records, "sam");
  assert.deepEqual(
    journals.map(({ id }) => id),
    ["harbour-2"],
  );
  assert.deepEqual(
    bookings.map(({ contact }) => contact),
    [deletedContact, "ida@example.com", deletedContact],
  );
});

await test("a record that cannot be removed fails the job instead of repeating it forever", async () => {
  let calls = 0;
  const records: Data = {
    journals: {
      list: async () => ({ items: [journal("harbour", "sam")], nextCursor: null }),
      async delete() {
        if (++calls > 5) throw new Error("Still asking");
        return { status: "referenced" };
      },
    },
    bookings: {
      list: async () => ({ items: [booking("one", "sam")], nextCursor: null }),
      update: async () => ({ status: "missing" }),
    },
  };
  await assert.rejects(forgetVisitor(records, "sam"), /harbour.*referenced/u);
  assert.equal(calls, 1);
  const { journals: _, ...rest } = records;
  const gone: Data = {
    ...rest,
    journals: { ...records.journals, list: async () => ({ items: [], nextCursor: null }) },
  };
  await forgetVisitor(gone, "sam");
});
