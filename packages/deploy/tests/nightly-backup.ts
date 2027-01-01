import type { SiteDefinition } from "@repo/definition";
import { startOfDay } from "@repo/definition/time";
import type { Json } from "@repo/definition/wire";
import type { FakeAccount } from "@repo/testing/cloudflare";

export function stageNight(
  account: FakeAccount,
  definition: SiteDefinition,
  { day, photo }: { day: string; photo: string },
) {
  const root = `shop-files/pakshi/backups/${day}`;
  const bytes = Buffer.from(photo);
  const schema = [
    {
      name: "pakshi_releases",
      sql: "CREATE TABLE pakshi_releases (number INTEGER PRIMARY KEY, definition TEXT, prepared_at INTEGER, live_at INTEGER, name TEXT)",
    },
    {
      name: "pakshi_restores",
      sql: "CREATE TABLE pakshi_restores (id TEXT PRIMARY KEY, taken_at INTEGER, restored_at INTEGER)",
    },
    { name: "pakshi_backups", sql: "CREATE TABLE pakshi_backups (source TEXT NOT NULL)" },
    { name: "photos", sql: "CREATE TABLE photos (key TEXT PRIMARY KEY, bytes INTEGER)" },
    {
      name: "pakshi_migrations",
      sql: "CREATE TABLE pakshi_migrations (module TEXT, number INTEGER, checksum TEXT)",
    },
  ].map((table) => ({ ...table, type: "table" }));
  const write = (key: string, value: Json) =>
    account.files.set(root + key, Buffer.from(JSON.stringify(value)));
  write("/snapshot/database.json", {
    files: [
      { key: `files/${photo}`, bytes: bytes.length },
      { key: "files/lost", bytes: 2 },
    ],
    missing: ["files/lost"],
    version: "nightly",
    migrations: { shop: 1, backups: 1 },
    release: 1,
    takenAt: startOfDay(day, "UTC"),
    schema,
    rules: {
      without: [],
      files: ["SELECT key, bytes FROM photos"],
      afterwards: [],
      withoutKey: [],
    },
    tables: [
      {
        name: "pakshi_releases",
        columns: ["number", "definition", "prepared_at", "live_at", "name"],
      },
      { name: "photos", columns: ["key", "bytes"] },
      { name: "pakshi_migrations", columns: ["module", "number", "checksum"] },
      { name: "pakshi_backups", columns: ["source"] },
    ],
  });
  write("/snapshot/records/0", [0, [1, JSON.stringify(definition), 1, 1, null]]);
  write("/snapshot/records/1", [1, [`files/${photo}`, bytes.length]]);
  write("/snapshot/records/2", [1, ["files/lost", 2]]);
  write("/snapshot/records/3", [2, ["shop", 1, "shop"]]);
  write("/snapshot/records/4", [2, ["backups", 1, "backups"]]);
  write("/snapshot/records/5", [3, ["original"]]);
  account.files.set(`shop-files/files/${photo}`, bytes);
  return { complete: () => write(".json", { id: "snapshot", pages: 6 }) };
}
