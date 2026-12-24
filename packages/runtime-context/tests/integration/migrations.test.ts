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

it("runs each migration once, also when two installers race, and appends new ones", async () => {
  await install({ module: "bookings", migrations: [first] });
  await env.DB.prepare("UPDATE bookings SET places=7").run();
  const next = { module: "bookings", migrations: [first, second] };
  await Promise.all([install(next), install(next)]);

  const { results } = await env.DB.prepare("SELECT places, confirmed FROM bookings").all();
  expect(results).toEqual([{ places: 7, confirmed: 0 }]);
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

it("keeps private tables on a live site, and makes them again in one restored from a backup", async () => {
  const vault = {
    module: "vault",
    migrations: [["CREATE TABLE vault_items (id TEXT PRIMARY KEY) STRICT"]],
    privateMigrations: [
      ["CREATE TABLE vault_private_codes (id TEXT PRIMARY KEY) STRICT"],
      ["ALTER TABLE vault_private_codes RENAME TO vault_private_keys"],
    ],
  } as const;
  const keys = async () =>
    (await env.DB.prepare("SELECT id FROM vault_private_keys").all()).results;
  await install(vault);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO vault_items VALUES ('safe')"),
    env.DB.prepare("INSERT INTO vault_private_keys VALUES ('safe')"),
  ]);
  await install(vault);
  expect(await keys()).toEqual([{ id: "safe" }]);

  // A backup leaves both out.
  await env.DB.batch([
    env.DB.prepare("DROP TABLE vault_private_keys"),
    env.DB.prepare("DROP TABLE runtime_private_migrations"),
  ]);
  await install(vault);
  expect(await keys()).toEqual([]);
  expect(await env.DB.prepare("SELECT id FROM vault_items").first("id")).toBe("safe");
});
