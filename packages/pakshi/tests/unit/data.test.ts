import assert from "node:assert/strict";
import { test } from "node:test";

import { collection, datetime, defineSite, integer, reference } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

type Call = Parameters<RuntimeBinding["invoke"]>[0];

const config = defineSite({
  collections: {
    slots: collection({
      fields: { startsAt: datetime({ required: true }), free: integer() },
    }),
    bookings: collection({ fields: { slot: reference("slots") } }),
  },
  modules: {},
});

function connect(answer: (call: Call) => Awaited<ReturnType<RuntimeBinding["invoke"]>>) {
  const calls: Call[] = [];
  const binding: RuntimeBinding = {
    async invoke(call) {
      calls.push(call);
      return answer(call);
    },
    request: async () => new Response(null, { status: 404 }),
  };
  return { calls, site: createClient(config, { PAKSHI: binding }) };
}

const stored = {
  id: "nine",
  version: "v1",
  createdAt: "2027-01-01T08:00:00.000Z",
  updatedAt: "2027-01-01T08:00:00.000Z",
  startsAt: "2027-01-04T09:00:00.000Z",
};

await test("records and their included references come back with dates", async () => {
  const { site } = connect(() => ({
    id: "one",
    version: "v1",
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    slotId: "nine",
    slot: stored,
  }));
  const booking = await site.data.bookings.get("one", { include: { slot: true } });
  assert.equal(booking?.slot?.startsAt.getTime(), Date.UTC(2027, 0, 4, 9));
  assert.equal(booking?.createdAt.getTime(), Date.UTC(2027, 0, 1, 8));
});

await test("a limit counts the visitor that the client was created for", async () => {
  const calls: Call[] = [];
  const binding: RuntimeBinding = {
    invoke: async (call) => calls.push(call) < 2,
    request: async () => new Response(null, { status: 404 }),
  };
  const site = createClient(config, { PAKSHI: binding }, { address: "192.0.2.1" });
  assert.deepEqual([await site.limit("book"), await site.limit("book")], [true, false]);
  const [call] = calls;
  assert.deepEqual(call?.credentials, { address: "192.0.2.1" });
});

await test("an undefined filter or guard fails instead of matching every record", async () => {
  const { site, calls } = connect(() => 0);
  const search = (where: Record<string, undefined>) => site.data.bookings.count(where);
  await assert.rejects(async () => search({ slot: undefined }), /bookings\.slot is undefined/u);
  const guard = { ifVersion: undefined };
  // SAFETY: A site can compile without exactOptionalPropertyTypes, which would refuse this.
  const remove = () => site.data.slots.delete("nine", guard as {});
  await assert.rejects(async () => remove(), /for slots is undefined/u);
  assert.deepEqual(calls, []);
});

await test("a batch names the record that stopped it", async () => {
  const { site } = connect(() => ({ status: "unmet", operation: 1 }));
  const batch = site.data.batch();
  batch.bookings.create({ slot: "nine" });
  batch.slots.increment("nine", { by: { free: -1 }, if: { free: { gte: 1 } } });
  assert.deepEqual(await batch.commit(), { status: "unmet", collection: "slots", id: "nine" });
});

/** Answers `list` as the Runtime does, from the records that are there at that moment. */
function appointments(ids: string[]) {
  return connect(({ operation, input }) => {
    if (operation === "commit") {
      // SAFETY: The client sends one deletion at a time here.
      const [{ id }] = input as readonly [{ readonly id: string }];
      ids.splice(ids.indexOf(id), 1);
      return { status: "saved", record: null };
    }
    // SAFETY: Every other call here is a list.
    const { limit, cursor = "" } = input as { readonly limit: number; readonly cursor?: string };
    const rest = ids.filter((id) => id > cursor);
    const items = rest.slice(0, limit).map((id) => ({ ...stored, id }));
    return { items, nextCursor: rest.length > limit ? (items.at(-1)?.id ?? null) : null };
  }).site;
}
const numbered = (total: number) =>
  Array.from({ length: total }, (_, index) => "slot-" + String(index).padStart(4, "0"));

await test("a loop over all records reads each page, also while it deletes them", async () => {
  const ids = numbered(250);
  const site = appointments(ids);
  const seen = [];
  for await (const slot of site.data.slots.all()) {
    seen.push(slot.id);
    await site.data.slots.delete(slot.id);
  }
  assert.deepEqual(seen, numbered(250));
  assert.deepEqual(ids, []);
});
