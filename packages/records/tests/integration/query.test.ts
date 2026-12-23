import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { makeRecords, type DataConfig } from "../../src/index.ts";

const environment = { origin: "https://walks.example", secret: crypto.randomUUID() };
const booking = {
  label: "Bookings",
  fields: {
    route: "text",
    places: { type: "integer", editable: true },
    dates: "dates",
  },
  managed: { confirmed: "date" },
} as const;
const config: DataConfig = { id: "data", collections: { bookings: booking, trips: booking } };
const day = "2028-02-29";
const orderBy = { places: "asc" } as const;

async function start() {
  const store = makeRecords(env.DB, config, environment);
  await store.initialize();
  async function reserve(
    key: string,
    route: string,
    places: number,
    owner = "ada",
    confirmed?: string,
  ) {
    const result = await store.create(owner, "bookings", key, { route, places, dates: [day] });
    assert(result.status === "saved");
    if (!confirmed) return result.record;
    const { id, version } = result.record;
    const decision = await store.update("bookings", id, version, { confirmed });
    assert(decision.status === "saved");
    return decision.record;
  }
  return { store, reserve };
}

it("filters the signed-in visitor's records before sorting and limiting a page", async () => {
  const { store, reserve } = await start();
  await reserve("other", "Ridge", 4, "ben");
  await reserve("wrong", "Bay", 4);
  await reserve("below", "Ridge", 1);
  await reserve("above", "Ridge", 5);
  const four = await reserve("four", "Ridge", 4);
  const three = await reserve("three", "Ridge", 3);
  const two = await reserve("two", "Ridge", 2);
  const query = { where: { route: "Ridge", places: { gte: 2, lt: 5 } }, orderBy, limit: 2 };
  const page = await store.list("bookings", "ada", query);
  assert(page?.nextCursor);
  expect(page.items).toEqual([two, three]);
  const changed = await store.update("bookings", three.id, three.version, { places: 6 }, "ada");
  assert(changed.status === "saved");
  const next = await store.list("bookings", "ada", {
    where: { places: { lt: 5, gte: 2 }, route: "Ridge" },
    orderBy,
    limit: 2,
    cursor: page.nextCursor,
  });
  expect(next).toEqual({ items: [four], nextCursor: null });
  expect(
    (
      await store.list("bookings", "ada", {
        where: { places: { gt: 1, lte: 4 }, dates: [day], route: "Ridge" },
        orderBy: { places: "desc" },
      })
    )?.items,
  ).toEqual([four, two]);
});

it("breaks ties by ID and pages through missing optional values in either direction", async () => {
  const { store, reserve } = await start();
  const pending = await reserve("pending", "Ridge", 2);
  const later = await reserve("later", "Bay", 3, "ada", "2028-03-02");
  const larger = await reserve("larger", "Ridge", 8, "ada", day);
  const tied = [
    await reserve("first", "Ridge", 2, "ada", day),
    await reserve("second", "Ridge", 2, "ada", day),
  ].sort((a, b) => a.id.localeCompare(b.id));
  for (const direction of ["asc", "desc"] as const) {
    const query = { orderBy: { confirmed: direction, places: "desc" }, limit: 1 } as const;
    const expected =
      direction === "asc" ? [pending, larger, ...tied, later] : [later, larger, ...tied, pending];
    let page = await store.list("bookings", "ada", query);
    for (const [index, record] of expected.entries()) {
      assert(page);
      expect(page.items).toEqual([record]);
      if (index < expected.length - 1) {
        assert(page.nextCursor);
        page = await store.list("bookings", "ada", { ...query, cursor: page.nextCursor });
      }
    }
    expect(page?.nextCursor).toBeNull();
  }
  expect((await store.list("bookings", "ada", { where: { confirmed: null } }))?.items).toEqual([
    pending,
  ]);
  expect(
    (await store.list("bookings", "ada", { where: { confirmed: { gt: day } } }))?.items,
  ).toEqual([later]);
});

it("binds the cursor to the environment, collection, owner, filters and order", async () => {
  const { store, reserve } = await start();
  await reserve("one", "Ridge", 2);
  const second = await reserve("two", "Ridge", 3);
  const query = { where: { route: "Ridge" }, orderBy, limit: 1 };
  const page = await store.list("bookings", "ada", query);
  assert(page?.nextCursor);
  const input = { ...query, cursor: page.nextCursor };
  const other = makeRecords(env.DB, config, { ...environment, origin: "https://other.example" });
  expect(await other.list("bookings", "ada", input)).toBeNull();
  const rotated = makeRecords(env.DB, config, { ...environment, secret: crypto.randomUUID() });
  expect(await rotated.list("bookings", "ada", input)).toBeNull();
  expect(await store.list("trips", "ada", input)).toBeNull();
  expect(await store.list("bookings", "ben", input)).toBeNull();
  expect(await store.list("bookings", null, input)).toBeNull();
  for (const changed of [
    { ...input, where: { route: "Bay" } },
    { ...input, orderBy: { places: "desc" } },
    { ...input, orderBy: { route: "asc" } },
    { ...input, limit: 2 },
    { ...input, cursor: input.cursor + "x" },
  ] as const) {
    expect(await store.list("bookings", "ada", changed)).toBeNull();
  }
  const restarted = makeRecords(env.DB, config, environment);
  expect(await restarted.list("bookings", "ada", input)).toEqual({
    items: [second],
    nextCursor: null,
  });
});

it("rejects invalid or undefined filters and unknown sort columns", async () => {
  const { store, reserve } = await start();
  await reserve("one", "Ridge", 2);
  for (const query of [
    { where: { owner: "ben" } },
    { where: { route: null } },
    { where: { places: "2" } },
    { where: { places: {} } },
    { where: { places: { gte: "2" } } },
    { where: { dates: { lt: day } } },
    { where: { confirmed: "2027-02-29" } },
    { orderBy: { dates: "asc" } },
    { orderBy: { constructor: "asc" } },
    { orderBy: { "places desc": "asc" } },
    { limit: 0 },
    { limit: 1.5 },
    { limit: 101 },
  ] as const) {
    expect(await store.list("bookings", "ada", query)).toBeNull();
  }
  // @ts-expect-error Untyped Worker callers can supply an explicit undefined filter.
  expect(await store.list("bookings", "ada", { where: { route: undefined } })).toBeNull();
  expect(
    // @ts-expect-error A valid lower bound cannot hide an undefined upper bound.
    await store.list("bookings", "ada", { where: { places: { gte: 1, lt: undefined } } }),
  ).toBeNull();
});
