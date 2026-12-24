import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createBackup, restoreBackup, type BackupSource } from "@repo/recovery-kit";
import { decodeBuild } from "@repo/release-format";

import { siteBuild } from "./database.ts";

const identity = {
  host: "managed",
  project: "walks",
  databaseId: "walks-db",
  runtimeVersion: "runtime-2",
  deployment: 5,
} as const;
const build = siteBuild({
  modules: ["auth", "content", "maps"].map((id) => ({
    id,
    runtime: `@pakshi/${id}-runtime`,
    options: {},
  })),
});

/** A rollback has removed the dog kennel, which still has rows and files. */
const dump = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE auth_user(id TEXT PRIMARY KEY, note TEXT NOT NULL) STRICT;
INSERT INTO auth_user VALUES('camille', replace('It''s 5; \u00e9t\u00e9\\nagain','\\n',char(10)));
CREATE TABLE content_schedules(entry_id TEXT PRIMARY KEY, due_at INTEGER) STRICT;
INSERT INTO content_schedules VALUES('beach', 200);
CREATE TABLE dogkennel_stays(id INTEGER PRIMARY KEY AUTOINCREMENT, waiver TEXT,
  guest TEXT REFERENCES auth_user(id), created_at TEXT DEFAULT (datetime('now'))) STRICT;
INSERT INTO dogkennel_stays VALUES(1, 'stay-1', 'camille', '2026-01-01 12:00:00');
CREATE TABLE runtime_files(module TEXT PRIMARY KEY, query TEXT NOT NULL) STRICT;
INSERT INTO runtime_files VALUES('dog-kennel', 'SELECT waiver FROM dogkennel_stays');
`;
const kept = ["auth_user", "content_schedules", "dogkennel_stays", "runtime_files"];
const files = {
  "dog-kennel/stay-1": "%PDF-",
  "maps/tiles": "index",
  "maps/tiles/4/2.png": "tile",
  "maps/../../escape": "outside",
};

function stream(value: string) {
  const data = Buffer.from(value);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < data.length; i += 17) controller.enqueue(data.subarray(i, i + 17));
      controller.close();
    },
  });
}

interface Stored {
  readonly sql?: string;
  readonly bucket?: ReadonlyMap<string, string>;
}

function site({ sql = dump, bucket = new Map(Object.entries(files)) }: Stored = {}): BackupSource {
  return {
    listFiles: async (prefix = "") =>
      Array.from(bucket)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, body]) => ({ key, size: Buffer.byteLength(body) })),
    async readFile(key) {
      const body = bucket.get(key);
      return body === undefined ? null : stream(body);
    },
    moduleTables: async () => [
      ...kept,
      "auth_private_session",
      "runtime_private_migrations",
      "staff_member",
      "sqlite_sequence",
    ],
    async exportDatabase(tables) {
      assert.deepEqual(tables, kept);
      return { bookmark: "d1-checkpoint", sql: stream(sql) };
    },
  };
}

const backup = (directory: string, source = site()) =>
  createBackup({ directory, identity, mode: "production", build, source });

await test("a restore has the build, rows and files of every module, and schedules that cannot run", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "archive-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await backup(archive);
  assert.partialDeepStrictEqual(report, {
    identity,
    bookmark: "d1-checkpoint",
    files: { maps: 3, "dog-kennel": 1 },
    missing: [],
  });
  assert.equal(statSync(archive).mode & 0o777, 0o700);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.equal(decodeBuild(readFileSync(join(directory, "build.pakshi"))).id, build.id);

  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT note FROM auth_user").get()?.note, "It's 5; été\nagain");
  assert.equal(db.prepare("SELECT waiver FROM dogkennel_stays").get()?.waiver, "stay-1");
  assert.equal(db.prepare("SELECT due_at FROM evidence_content_schedules").get()?.due_at, 200);

  assert.equal(readFileSync(join(directory, "dog-kennel", "stay-1"), "utf8"), "%PDF-");
  const maps = readdirSync(join(directory, "maps"));
  assert.deepEqual(maps.map((name) => readFileSync(join(directory, "maps", name), "utf8")).sort(), [
    "index",
    "outside",
    "tile",
  ]);
});

await test("a backup without a file that a row needs names it, and its command does not succeed", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "lost-file-"));
  const report = await backup(join(temp.path, "archive"), site({ bucket: new Map() }));
  assert.deepEqual(report.missing, ["dog-kennel/stay-1"]);
  const code = `import { printReport } from "@repo/recovery-kit"; printReport(${JSON.stringify(report)});`;
  const command = spawnSync(process.execPath, ["--input-type=module", "-e", code]);
  assert.equal(command.status, 2);
});

await test("an incomplete or unexpected export leaves no archive", async (context) => {
  const cases = [
    ["a truncated export", site({ sql: dump.trimEnd().slice(0, -1) }), /unsupported SQL/],
    [
      "a missing table",
      site({ sql: dump.replace(/^.*content_schedules.*$/gmu, "") }),
      /database is incomplete/,
    ],
    [
      "a broken reference",
      site({ sql: dump.replace("'stay-1', 'camille'", "'stay-1', 'nobody'") }),
      /database is incomplete/,
    ],
    [
      "a private table",
      site({ sql: dump + "CREATE TABLE auth_private_session(token TEXT);" }),
      /unsupported SQL/,
    ],
    [
      "another database",
      site({ sql: dump + "ATTACH DATABASE 'other.db' AS other;" }),
      /unsupported SQL/,
    ],
    [
      "a file that is listed but cannot be read",
      { ...site(), readFile: async () => null },
      /still lists dog-kennel\/stay-1/,
    ],
    [
      "a file that is cut short",
      { ...site(), readFile: async () => stream("%") },
      /missing or incomplete/,
    ],
  ] as const;
  for (const [name, source, reason] of cases)
    await context.test(name, async () => {
      using temp = mkdtempDisposableSync(join(tmpdir(), "incomplete-"));
      await assert.rejects(backup(join(temp.path, "archive"), source), reason);
      assert.deepEqual(readdirSync(temp.path), []);
    });
});

await test("a damaged archive restores nothing, and a restore never replaces a directory", async (context) => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "damaged-"));
  for (const [file, reason] of [
    ["manifest.json", /manifest checksum/],
    ["database.sqlite", /database checksum/],
    ["dog-kennel/stay-1", /object checksums/],
  ] as const)
    await context.test(file, async () => {
      const archive = join(temp.path, encodeURIComponent(file));
      await backup(archive);
      const path = join(archive, file);
      const bytes = readFileSync(path);
      bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
      chmodSync(path, 0o600);
      writeFileSync(path, bytes);
      const directory = join(temp.path, "inspection");
      await assert.rejects(restoreBackup({ archive, directory }), reason);
      assert.equal(readdirSync(temp.path).includes("inspection"), false);
    });
  const archive = join(temp.path, "archive");
  await backup(archive);
  const occupied = join(temp.path, "occupied");
  mkdirSync(occupied);
  await assert.rejects(restoreBackup({ archive, directory: occupied }), /new directory/);
});

await test("a backup that this version can't read says which version can", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "foreign-"));
  const archive = join(temp.path, "archive");
  await backup(archive);
  const [manifest, sum] = [join(archive, "manifest.json"), join(archive, "manifest.sha256")];
  const later = readFileSync(manifest, "utf8").replace('"format": 5', '"format": 6');
  for (const [path, text] of [
    [manifest, later],
    [sum, createHash("sha256").update(later).digest("hex")],
  ] as const) {
    chmodSync(path, 0o600);
    writeFileSync(path, text);
  }
  await assert.rejects(
    restoreBackup({ archive, directory: join(temp.path, "copy") }),
    /Another version of Pakshi made this backup.*Install the version of @pakshi\/cli/u,
  );
});
