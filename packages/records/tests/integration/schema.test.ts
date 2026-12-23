import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { makeRecords, type Collection } from "../../src/index.ts";

const bookings = {
  label: "Bookings",
  fields: { contact: "text" },
  managed: { leader: "text" },
} satisfies Collection;

function open(definition: Collection = bookings) {
  return makeRecords(env.DB, { id: "data", collections: { bookings: definition } });
}

it("keeps a staff estimate across reloads, old writers and hiding the field", async () => {
  const original = open();
  await original.initialize();
  const created = await original.create("ada", "bookings", "first", { contact: "Ada" });
  assert(created.status === "saved");
  const { id, version } = created.record;
  const next = open({ ...bookings, managed: { estimate: "integer", leader: "text" } });
  await next.initialize();
  expect(await next.get("bookings", id)).toEqual(created.record);
  const priced = await next.update("bookings", id, version, { estimate: 125 });
  assert(priced.status === "saved");
  expect(priced.record.values).toEqual({ contact: "Ada", estimate: 125 });

  await original.initialize();
  const assigned = await original.update("bookings", id, priced.record.version, { leader: "Jo" });
  assert(assigned.status === "saved");
  expect(assigned.record.values).toEqual({ contact: "Ada", leader: "Jo" });
  await next.initialize();
  expect(await next.create("ada", "bookings", "first", { contact: "Ada" })).toMatchObject({
    status: "saved",
    record: { id, values: { contact: "Ada", leader: "Jo", estimate: 125 } },
  });
});

it("refuses to reinterpret fields, even with the same SQL type, and leaves the old writer usable", async () => {
  const original = open();
  await original.initialize();
  const created = await original.create("ada", "bookings", "first", { contact: "Ada" });
  assert(created.status === "saved");
  for (const definition of [
    { ...bookings, fields: { contact: "integer" } },
    { ...bookings, fields: { contact: "dates" } },
    { ...bookings, fields: { contact: "text", seats: "integer" } },
    { ...bookings, fields: { name: "text" } },
    { ...bookings, fields: { leader: "text" }, managed: { contact: "text" } },
  ] satisfies Collection[]) {
    await expect(open(definition).initialize()).rejects.toThrow(/bookings\..*--fresh/u);
  }
  expect(await original.create("ben", "bookings", "second", { contact: "Ben" })).toMatchObject({
    status: "saved",
  });
  expect(await original.get("bookings", created.record.id)).toEqual(created.record);
});

it("checks a pre-existing table and its values before adopting it and adding a column", async () => {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE records_626f6f6b696e6773 (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      version TEXT NOT NULL, created_at INTEGER NOT NULL,
      field_636f6e74616374 TEXT NOT NULL, field_6c6561646572 TEXT,
      UNIQUE(owner,idempotency_key)
    ) STRICT`),
    env.DB.prepare(
      `INSERT INTO records_626f6f6b696e6773 VALUES (?, 'ada', 'first', 'v1', 10, 'Ada', 'Jo')`,
    ).bind(id),
  ]);
  for (const contact of ["integer", "date", "dates"] as const) {
    await expect(open({ ...bookings, fields: { contact } }).initialize()).rejects.toThrow(
      /bookings\.contact/u,
    );
  }
  const upgraded = open({ ...bookings, managed: { leader: "text", estimate: "integer" } });
  await upgraded.initialize();
  const saved = await upgraded.update("bookings", id, "v1", { estimate: 45 });
  assert(saved.status === "saved");
  expect(saved.record.values).toEqual({ contact: "Ada", leader: "Jo", estimate: 45 });
});

it("allows competing initializers to install the same extension once", async () => {
  const original = open();
  await Promise.all([original.initialize(), open().initialize()]);
  const candidate = { ...bookings, managed: { estimate: "integer" } } satisfies Collection;
  const next = open(candidate);
  await Promise.all([next.initialize(), open(candidate).initialize()]);
  const first = await original.create("ada", "bookings", "first", { contact: "Ada" });
  assert(first.status === "saved");
  const { id, version } = first.record;
  expect(await next.update("bookings", id, version, { estimate: 60 })).toMatchObject({
    status: "saved",
    record: { values: { estimate: 60 } },
  });
});
