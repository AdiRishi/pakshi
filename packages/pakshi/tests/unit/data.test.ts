import assert from "node:assert/strict";
import { test } from "node:test";

import { collection, datetime, defineSite, integer, reference, text } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

type Call = Parameters<RuntimeBinding["invoke"]>[0];

const config = defineSite({
  collections: {
    slots: collection({
      fields: { startsAt: datetime({ required: true }), free: integer(), note: text() },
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
  assert.throws(
    () => defineSite({ modules: { limit: { id: "own", client: () => ({}) } } }),
    /another name for modules\.limit/u,
  );
});

await test("an undefined filter fails instead of matching every record", async () => {
  const { site, calls } = connect(() => 0);
  const search = (where: Record<string, undefined | { in: undefined }>) =>
    site.data.bookings.count(where);
  await assert.rejects(async () => search({ slot: undefined }), /bookings\.slot is undefined/u);
  await assert.rejects(async () => search({ slot: { in: undefined } }), /bookings\.slot/u);
  assert.deepEqual(calls, []);
});

await test("an undefined guard fails instead of dropping the check", async () => {
  const { site, calls } = connect(() => ({ status: "saved", record: null }));
  const guards: { ifVersion?: undefined; if?: undefined }[] = [
    { ifVersion: undefined },
    { if: undefined },
  ];
  for (const guard of guards) {
    // SAFETY: A site can compile without exactOptionalPropertyTypes, which would refuse this.
    const remove = () => site.data.slots.delete("nine", guard as {});
    await assert.rejects(async () => remove(), /for slots is undefined/u);
  }
  assert.deepEqual(calls, []);
});

await test("an optional field set to undefined is left out", async () => {
  const { site, calls } = connect(() => ({ status: "saved", record: stored }));
  const result = await site.data.slots.create({
    startsAt: new Date("2027-01-04T09:00:00Z"),
    note: undefined,
  });
  assert.equal(result.status, "saved");
  const [operation] = Array.isArray(calls[0]?.input) ? calls[0].input : [];
  assert.partialDeepStrictEqual(operation, {
    type: "create",
    collection: "slots",
    values: { startsAt: "2027-01-04T09:00:00.000Z" },
  });
  assert.doesNotMatch(JSON.stringify(operation), /note/u);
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
  });
}
const numbered = (total: number) =>
  Array.from({ length: total }, (_, index) => "slot-" + String(index).padStart(4, "0"));

await test("a loop over all records reads each page, also while it deletes them", async () => {
  const ids = numbered(250);
  const { site, calls } = appointments(ids);
  const startsAt = { gte: new Date("2027-01-04T00:00:00.000Z") };
  const query = { where: { startsAt }, orderBy: { startsAt: "asc" } } as const;
  const seen = [];
  for await (const slot of site.data.slots.all(query)) {
    seen.push(slot.id);
    await site.data.slots.delete(slot.id);
  }
  assert.deepEqual(seen, numbered(250));
  assert.deepEqual(ids, []);
  const lists = calls.filter(({ operation }) => operation === "list");
  const where = { startsAt: { gte: "2027-01-04T00:00:00.000Z" } };
  const page = { collection: "slots", where, orderBy: { startsAt: "asc" }, limit: 100 };
  assert.deepEqual(
    lists.map(({ input }) => input),
    [page, { ...page, cursor: "slot-0099" }, { ...page, cursor: "slot-0199" }],
  );
});

await test("a loop that stops early asks for no further page", async () => {
  const { site, calls } = appointments(numbered(250));
  for await (const { id } of site.data.slots.all()) if (id === "slot-0100") break;
  assert.equal(calls.length, 2);
});
