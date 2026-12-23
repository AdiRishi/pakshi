import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { applyModuleMigrations, type ModuleMigration } from "../../src/modules.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const bookings = {
  owner: "bookings",
  id: 1,
  statements: [
    "CREATE TABLE bookings (places INTEGER NOT NULL) STRICT",
    "INSERT INTO bookings VALUES (3)",
  ],
} satisfies ModuleMigration;

const confirmed = {
  owner: "bookings",
  id: 2,
  statements: ["ALTER TABLE bookings ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0"],
} satisfies ModuleMigration;

const totals = {
  owner: "reports",
  id: 1,
  requires: [{ owner: "bookings", id: 2 }],
  statements: [
    "CREATE TABLE totals AS SELECT sum(places) AS places FROM bookings WHERE confirmed=0",
  ],
} satisfies ModuleMigration;

it("orders steps within an owner and satisfies other owners' prerequisites before installing them", async () => {
  const db = env.DB;
  await applyModuleMigrations(db, [totals, confirmed, bookings]);
  await db.prepare("UPDATE bookings SET places=7").run();
  await applyModuleMigrations(db, [bookings, confirmed]);
  await applyModuleMigrations(db, [bookings, totals, confirmed]);

  expect(await db.prepare("SELECT places FROM totals").first("places")).toBe(3);
  expect(await db.prepare("SELECT places FROM bookings").first("places")).toBe(7);
});

it.each([
  { problem: "duplicate", steps: [bookings, bookings] },
  { problem: "missing prerequisite", steps: [bookings, totals] },
  { problem: "missing predecessor", steps: [confirmed] },
  { problem: "cycle", steps: [bookings, { ...confirmed, requires: [totals] }, totals] },
  { problem: "unnumbered step", steps: [bookings, { ...totals, id: 0 }] },
  { problem: "empty owner", steps: [bookings, { ...totals, owner: "" }] },
])("leaves module data untouched on invalid plans ($problem)", async ({ steps }) => {
  const db = env.DB;
  await expect(applyModuleMigrations(db, steps)).rejects.toMatchObject({ _tag: "MigrationError" });
  expect(await db.prepare("SELECT 1 FROM sqlite_schema WHERE name='bookings'").first()).toBeNull();
});

it("rejects an incomplete history instead of replaying a missing prerequisite", async () => {
  const db = env.DB;
  await applyModuleMigrations(db, [bookings, confirmed, totals]);
  await db.prepare("DELETE FROM module_migrations WHERE owner='bookings' AND id=2").run();
  await expect(applyModuleMigrations(db, [bookings, confirmed, totals])).rejects.toMatchObject({
    owner: "reports",
    id: 1,
    message: expect.stringContaining("bookings:2"),
  });
});

it("refuses an installation that omits an applied step for a participating owner", async () => {
  const db = env.DB;
  await applyModuleMigrations(db, [bookings, confirmed]);
  await expect(applyModuleMigrations(db, [bookings])).rejects.toMatchObject({
    owner: "bookings",
    id: 2,
  });
});

it("detects changed SQL or prerequisites before installing an unrelated step", async () => {
  const db = env.DB;
  await applyModuleMigrations(db, [bookings, confirmed, totals]);
  const pending = {
    owner: "calendar",
    id: 1,
    statements: ["DELETE FROM bookings"],
  } satisfies ModuleMigration;

  for (const changed of [
    { ...totals, statements: ["SELECT 1"] },
    { ...totals, requires: [{ owner: "bookings", id: 1 }] },
  ] satisfies ModuleMigration[]) {
    await expect(
      applyModuleMigrations(db, [pending, bookings, confirmed, changed]),
    ).rejects.toMatchObject({
      owner: "reports",
      id: 1,
      message: expect.stringMatching(/checksum/iu),
    });
  }
  expect(await db.prepare("SELECT places FROM bookings").first("places")).toBe(3);
});

it("rolls back the failed step and resumes after the last committed change", async () => {
  const db = env.DB;
  const steps = [
    bookings,
    {
      owner: "bookings",
      id: 2,
      statements: ["UPDATE bookings SET places=places+1", "INSERT INTO notices VALUES ('ready')"],
    },
    { owner: "bookings", id: 3, statements: ["UPDATE bookings SET places=places+2"] },
  ] satisfies ModuleMigration[];
  await expect(applyModuleMigrations(db, steps)).rejects.toMatchObject({
    owner: "bookings",
    id: 2,
    cause: expect.any(Error),
  });
  expect(await db.prepare("SELECT places FROM bookings").first("places")).toBe(3);

  await db.prepare("CREATE TABLE notices (message TEXT)").run();
  await applyModuleMigrations(db, steps);
  await applyModuleMigrations(db, steps);
  expect(await db.prepare("SELECT places FROM bookings").first("places")).toBe(6);
  expect(await db.prepare("SELECT message FROM notices").raw()).toEqual([["ready"]]);
});

it("allows simultaneous installers to commit a non-repeatable change only once", async () => {
  const db = env.DB;
  const install = () => applyModuleMigrations(db, [bookings, confirmed, totals]);
  await Promise.all([install(), install(), install()]);
  expect(await db.prepare("SELECT places FROM totals").raw()).toEqual([[3]]);
});

it("adopts a change finished concurrently by an older Runtime without migration history", async () => {
  const db = env.DB;
  await applyModuleMigrations(db, [bookings]);
  const steps = [
    bookings,
    {
      ...confirmed,
      adoptIf: "SELECT 1 FROM pragma_table_info('bookings') WHERE name='confirmed'",
    },
  ];
  await applyModuleMigrations(
    {
      prepare: (sql) => db.prepare(sql),
      async batch(statements) {
        await db
          .prepare("ALTER TABLE bookings ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0")
          .run();
        return db.batch(statements);
      },
    },
    steps,
  );
  await applyModuleMigrations(db, [...steps, totals]);
  expect(await db.prepare("SELECT places FROM totals").first("places")).toBe(3);
});

it("recovers a committed migration after losing the D1 batch response", async () => {
  const db = env.DB;
  await applyModuleMigrations(
    {
      prepare: (sql) => db.prepare(sql),
      async batch(statements) {
        await db.batch(statements);
        throw new Error("Connection closed before reading the response.");
      },
    },
    [bookings],
  );
  await applyModuleMigrations(db, [bookings, confirmed, totals]);
  expect(await db.prepare("SELECT places FROM totals").raw()).toEqual([[3]]);
});

it("rejects a competing installer with a different change for the same identity", async () => {
  const db = env.DB;
  const results = await Promise.allSettled([
    applyModuleMigrations(db, [bookings]),
    applyModuleMigrations(db, [
      { ...bookings, statements: ["CREATE TABLE alternatives (id INTEGER)"] },
    ]),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results).toContainEqual({
    status: "rejected",
    reason: expect.objectContaining({
      owner: "bookings",
      id: 1,
      message: expect.stringMatching(/checksum/iu),
    }),
  });
  expect(
    await db
      .prepare("SELECT count(*) FROM sqlite_schema WHERE name IN ('bookings', 'alternatives')")
      .first("count(*)"),
  ).toBe(1);
});
