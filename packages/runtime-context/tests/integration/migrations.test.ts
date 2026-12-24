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

/** A module whose private table has been renamed, filled and given another column since. */
const vault = {
  module: "vault",
  migrations: [["CREATE TABLE vault_items (id TEXT PRIMARY KEY) STRICT"]],
  privateMigrations: [
    [
      "CREATE TABLE vault_private_codes (id TEXT PRIMARY KEY REFERENCES vault_items (id)) STRICT",
      "CREATE INDEX vault_private_order ON vault_private_codes (id)",
    ],
    [
      "ALTER TABLE vault_private_codes RENAME TO vault_private_keys",
      "ALTER TABLE vault_private_keys ADD COLUMN hash TEXT",
      "DROP INDEX vault_private_order",
      "CREATE INDEX vault_private_order ON vault_private_keys (hash)",
    ],
  ],
} as const satisfies ModuleMigrations;
const keys = async () =>
  (await env.DB.prepare("SELECT id, hash FROM vault_private_keys").all()).results;

it("runs private migrations once on a live site, whatever they have renamed", async () => {
  const { module, migrations, privateMigrations } = vault;
  await install({ module, migrations, privateMigrations: [privateMigrations[0]] });
  await Promise.all([install(vault), install(vault)]);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO vault_items VALUES ('safe')"),
    env.DB.prepare("INSERT INTO vault_private_keys VALUES ('safe', 'hash')"),
  ]);
  await install(vault);
  expect(await keys()).toEqual([{ id: "safe", hash: "hash" }]);
});

it("makes private tables again in a database restored from a backup", async () => {
  await install(vault);
  await env.DB.prepare("INSERT INTO vault_items VALUES ('safe')").run();
  // A backup leaves both out.
  await env.DB.batch([
    env.DB.prepare("DROP TABLE vault_private_keys"),
    env.DB.prepare("DROP TABLE runtime_private_migrations"),
  ]);
  await install(vault);
  expect(await keys()).toEqual([]);
  expect(await env.DB.prepare("SELECT id FROM vault_items").first("id")).toBe("safe");
});

it("refuses an edited private migration", async () => {
  await install(vault);
  const edited = {
    ...vault,
    privateMigrations: [["CREATE TABLE vault_private_x (id TEXT)"], vault.privateMigrations[1]],
  } as const;
  await expect(install(edited)).rejects.toThrow("Private migration 1 of vault");
});
