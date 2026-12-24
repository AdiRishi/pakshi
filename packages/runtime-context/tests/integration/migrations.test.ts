import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { prepareMigrations, type ModuleMigrations } from "../../src/migrations.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const first = [
  "CREATE TABLE bookings (places INTEGER NOT NULL) STRICT",
  "INSERT INTO bookings VALUES (3)",
] as const;
const second = ["ALTER TABLE bookings ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0"] as const;

async function install(...modules: ModuleMigrations[]) {
  await (
    await prepareMigrations(env.DB, modules)
  )();
}

const places = () => env.DB.prepare("SELECT places FROM bookings").first("places");

it("runs each migration once and appends new ones to an installed module", async () => {
  await install({ module: "bookings", migrations: [first] });
  await env.DB.prepare("UPDATE bookings SET places=7").run();
  await install({ module: "bookings", migrations: [first, second] });
  await install({ module: "bookings", migrations: [first, second] });

  expect(await places()).toBe(7);
  expect(await env.DB.prepare("SELECT confirmed FROM bookings").first("confirmed")).toBe(0);
});

it("lets two installers race without repeating a change", async () => {
  const bookings = { module: "bookings", migrations: [first, second] };
  await Promise.all([install(bookings), install(bookings)]);
  expect(await env.DB.prepare("SELECT count(*) AS n FROM bookings").first("n")).toBe(1);
});

it("rolls back a migration whose last statement fails, so a fixed one can run", async () => {
  await expect(
    install({ module: "bookings", migrations: [[...first, "INSERT INTO missing VALUES (1)"]] }),
  ).rejects.toThrow("Migration 1 of bookings");
  await install({ module: "bookings", migrations: [first] });
  expect(await places()).toBe(3);
});

it("refuses an edited or missing migration before another module changes", async () => {
  await install({ module: "bookings", migrations: [first, second] });
  const reports = {
    module: "reports",
    migrations: [["CREATE TABLE reports (id TEXT) STRICT"]] as const,
  };

  await expect(
    install(reports, { module: "bookings", migrations: [[first[0]], second] }),
  ).rejects.toThrow(/Append a new migration/u);
  await expect(install(reports, { module: "bookings", migrations: [first] })).rejects.toThrow(
    /installed module is newer/u,
  );
  expect(
    await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE name='reports'").first(),
  ).toBeNull();
});

it("makes private tables again in a database restored from a backup, and keeps live ones", async () => {
  const migrations = [
    [
      "CREATE TABLE bookings_records (id TEXT PRIMARY KEY) STRICT",
      "CREATE TABLE bookings_private_links (id TEXT PRIMARY KEY) STRICT",
    ],
    ["ALTER TABLE bookings_private_links ADD COLUMN token TEXT"],
  ] as const;
  const bookings = { module: "bookings", migrations };
  const links = () => env.DB.prepare("SELECT id, token FROM bookings_private_links").all();
  await install(bookings);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO bookings_records VALUES ('walk-1')"),
    env.DB.prepare("INSERT INTO bookings_private_links VALUES ('walk-1', 'hash')"),
  ]);
  await install(bookings);
  expect((await links()).results).toEqual([{ id: "walk-1", token: "hash" }]);

  await env.DB.prepare("DROP TABLE bookings_private_links").run();
  await Promise.all([install(bookings), install(bookings)]);
  expect((await links()).results).toEqual([]);
  expect(await env.DB.prepare("SELECT id FROM bookings_records").first("id")).toBe("walk-1");
});
