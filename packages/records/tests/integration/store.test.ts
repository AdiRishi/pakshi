import { env } from "cloudflare:workers";
import * as Schema from "effect/Schema";
import { assert, expect, it, vi } from "vitest";

import { makeRecords, DataConfig, type Values } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const environment = { origin: "https://walks.example", secret: crypto.randomUUID() };
const config: DataConfig = {
  id: "data",
  collections: {
    bookings: {
      label: "Bookings",
      fields: { contact: "text", places: "integer", requestedDates: "dates" },
      managed: { confirmedDate: "date", leader: "text" },
    },
  },
};
const request = {
  contact: "Visitor",
  places: 5,
  requestedDates: ["2028-02-29", "2028-03-03"],
};

async function start() {
  const store = makeRecords(env.DB, config, environment);
  await store.initialize();
  return store;
}

it("reports an invalid field alongside valid fields instead of silently dropping it", () => {
  const collection = {
    label: "Walks",
    fields: { places: "integer", "first.name": "text" },
    managed: { date: "date" },
  };
  const decode = Schema.decodeUnknownSync(DataConfig);
  expect(() => decode({ id: "data", collections: { walks: collection } })).toThrow(/first\.name/u);
});

it("a date past the cutoff can only replay a saved request for its original owner", async () => {
  const store = await start();
  const saved = await store.create("ada", "bookings", "date", request);
  assert.equal(saved.status, "saved");
  expect(await store.create("ada", "bookings", "date", request, "retryOnly")).toEqual(saved);
  expect(await store.create("ada", "bookings", "later", request, "retryOnly")).toEqual({
    status: "invalid",
  });
  expect(await store.create("ben", "bookings", "date", request, "retryOnly")).toEqual({
    status: "invalid",
  });
});

it("simultaneous retries create one booking per owner and reject changed requests", async () => {
  const store = await start();
  const [first, retry] = await Promise.all([
    store.create("ada", "bookings", "same", request),
    store.create("ada", "bookings", "same", {
      places: 5,
      requestedDates: ["2028-02-29", "2028-03-03"],
      contact: "Visitor",
    }),
  ]);
  assert(first.status === "saved");
  expect(retry).toEqual(first);
  expect(await store.create("ada", "bookings", "same", { ...request, places: 6 })).toEqual({
    status: "conflict",
  });
  const other = await store.create("ben", "bookings", "same", { ...request, places: 2 });
  assert(other.status === "saved");
  expect(other.record.id).not.toEqual(first.record.id);

  const restarted = await start();
  expect(await restarted.list("bookings", "ada")).toEqual({
    items: [first.record],
    nextCursor: null,
  });
  expect(await restarted.list("bookings", "ben")).toEqual({
    items: [other.record],
    nextCursor: null,
  });
  expect((await restarted.list("bookings", null))?.items).toHaveLength(2);
});

it("rejects invalid visitor fields without reserving the key", async () => {
  const store = await start();
  for (const values of [
    { contact: "Visitor", places: 2 },
    { ...request, owner: "ben" },
    { ...request, confirmedDate: "2028-02-29" },
    { ...request, ["__proto__"]: "unexpected" },
    { ...request, contact: " " },
    { ...request, places: 1.5 },
    { ...request, places: Number.MAX_SAFE_INTEGER + 1 },
    { ...request, requestedDates: "2028-02-29" },
    { ...request, requestedDates: [] },
    { ...request, requestedDates: ["2027-02-29"] },
    { ...request, requestedDates: ["2028-02-29", "2028-02-29"] },
  ] satisfies Values[]) {
    expect(await store.create("ada", "bookings", "one", values)).toEqual({ status: "invalid" });
  }
  expect(await store.create("ada", "bookings", "", request)).toEqual({ status: "invalid" });
  expect(await store.create("", "bookings", "one", request)).toEqual({ status: "forbidden" });
  expect(await store.create("ada", "bookings", "one", request)).toMatchObject({
    status: "saved",
    record: { owner: "ada", values: request },
  });
});

it("distinguishes a changed create request from a create-if-absent retry when an input is omitted", async () => {
  const store = makeRecords(
    env.DB,
    {
      id: "data",
      collections: {
        journals: {
          label: "Journals",
          fields: { note: { type: "text", optional: true } },
        },
      },
    },
    environment,
  );
  await store.initialize();
  const saved = await store.create("ada", "journals", "one", { note: "Start at the bridge" });
  assert(saved.status === "saved");
  expect(await store.create("ada", "journals", "one", {})).toEqual({ status: "conflict" });
  expect(await store.create("ada", "journals", "one", {}, "retryOnly")).toEqual({
    status: "conflict",
  });
  expect(await store.create("ada", "journals", "one", {}, "ifAbsent")).toEqual(saved);
});

it("one confirmation wins and retrying creation preserves it", async () => {
  const store = await start();
  const initial = await store.create("ada", "bookings", "one", request);
  assert(initial.status === "saved");
  const { id, version } = initial.record;
  const results = await Promise.all(
    request.requestedDates.map((confirmedDate) =>
      store.update("bookings", id, version, { confirmedDate }),
    ),
  );
  const winner = results.find((result) => result.status === "saved");
  assert(winner);
  expect(results).toContainEqual({ status: "conflict" });
  expect(winner.record.version).not.toBe(version);
  expect(request.requestedDates).toContain(winner.record.values.confirmedDate);
  expect(await store.get("bookings", id)).toEqual(winner.record);
  expect(await store.create("ada", "bookings", "one", request)).toEqual(winner);
  expect(await store.list("bookings", "ada")).toEqual({ items: [winner.record], nextCursor: null });
});

it("does not grant visitor edits to an existing create-only collection", async () => {
  const store = await start();
  const saved = await store.create("ada", "bookings", "one", request);
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  for (const changes of [{ places: 6 }, { leader: "Jo" }]) {
    expect(await store.update("bookings", id, version, changes, "ada")).toEqual({
      status: "invalid",
    });
  }
  expect(await store.get("bookings", id, "ada")).toEqual(saved.record);
});

it("admits only one concurrent change to the same version across staff and owner writes", async () => {
  const bookings = {
    label: "Bookings",
    fields: { contact: { type: "text", editable: true } },
    managed: { leader: "text" },
  } as const;
  const store = makeRecords(env.DB, { id: "data", collections: { bookings } }, environment);
  await store.initialize();
  const saved = await store.create("ada", "bookings", "one", { contact: "Ada" });
  assert(saved.status === "saved");
  const { id, version } = saved.record;
  const results = await Promise.all([
    store.update("bookings", id, version, { leader: "Jo" }),
    store.update("bookings", id, version, { contact: "Ada Jones" }, "ada"),
  ]);
  const winner = results.find((result) => result.status === "saved");
  assert(winner);
  expect(results).toContainEqual({ status: "conflict" });
  expect(await store.get("bookings", id, "ada")).toEqual(winner.record);
});

it("only managed fields can change and rejected updates leave the reviewed version usable", async () => {
  const store = await start();
  const initial = await store.create("ada", "bookings", "one", request);
  assert(initial.status === "saved");
  expect(initial.record.values).toEqual(request);
  const { id, version } = initial.record;
  for (const changes of [
    {},
    { leader: "Alice", places: 4 },
    { requestedDates: ["2028-01-01"] },
    { confirmedDate: ["2028-02-29"] },
    { confirmedDate: "2028-02-29T00:00:00Z" },
    { confirmedDate: "2028-04-31" },
    { owner: "ben" },
  ] satisfies Values[]) {
    expect(await store.update("bookings", id, version, changes)).toEqual({ status: "invalid" });
  }
  const change = { leader: "Alice" };
  expect(await store.update("bookings", crypto.randomUUID(), version, change)).toEqual({
    status: "missing",
  });
  expect(await store.update("bookings", id, version, change)).toMatchObject({
    status: "saved",
    record: { values: { ...request, leader: "Alice" } },
  });
});

it("each page stays scoped to the owner even across same-time requests and new arrivals", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const store = await start();
  const now = Date.now();
  vi.setSystemTime(now);
  await store.create("ben", "bookings", "older", request);
  vi.setSystemTime(now + 1000);
  const ids: string[] = [];
  for (let index = 0; index < 28; index++) {
    const saved = await store.create("ada", "bookings", String(index), request);
    assert(saved.status === "saved");
    ids.push(saved.record.id);
  }
  const first = await store.list("bookings", "ada");
  assert(first?.nextCursor);
  expect(first.items).toHaveLength(25);
  vi.setSystemTime(now + 2000);
  const latest = await store.create("ada", "bookings", "new", request);
  assert(latest.status === "saved");
  expect((await store.list("bookings", "ada"))?.items[0]).toEqual(latest.record);
  const next = await store.list("bookings", "ada", first.nextCursor);
  assert(next);
  expect(next.nextCursor).toBeNull();
  expect([...first.items, ...next.items].map((item) => item.id).sort()).toEqual(ids.sort());
  expect(await store.list("bookings", "ben", first.nextCursor)).toBeNull();
  expect(await store.list("bookings", "ada", "bogus")).toBeNull();
  expect(await store.list("bookings", "")).toBeNull();
});

it("collection and field names preserve case and cannot overwrite the verified owner", async () => {
  const definition = {
    label: "Groups",
    fields: { name: "text", Name: "text", owner: "integer" },
    managed: { "visit-date": "date" },
  } as const;
  const store = makeRecords(
    env.DB,
    {
      id: "data",
      collections: { Groups: definition, groups: definition },
    },
    environment,
  );
  await store.initialize();
  const values = { name: "Harbour", Name: "Ridge", owner: -1 };
  const saved = await store.create("ada", "groups", "one", values);
  assert(saved.status === "saved");
  expect(saved.record.owner).toBe("ada");
  expect(saved.record.values).toEqual(values);
  expect(await store.get("Groups", saved.record.id)).toBeNull();
  expect(await store.list("constructor", null)).toBeNull();
});
