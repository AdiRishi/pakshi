import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";

import type { D1Database } from "@cloudflare/workers-types";
import type { BackupSource } from "@repo/recovery-kit";
import { sealBuild, type ReleaseBuild } from "@repo/release-format";
import { Miniflare } from "miniflare";
import { z } from "zod";

const file = (path: string) => ({ path, bytes: Buffer.from("export default {}") });
export const siteBuild = (config: ReleaseBuild["config"]) =>
  sealBuild({
    config,
    mainModule: "site.js",
    modules: [file("site.js")],
    assets: [],
    source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
      file,
    ),
  });

export function localSource(db: D1Database): BackupSource {
  return {
    async moduleTables() {
      const { results } = await db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all<{ name: string }>();
      return results.map(({ name }) => name);
    },
    async exportDatabase(tables) {
      const [dump] = await db
        .prepare("PRAGMA miniflare_d1_export(?,?,?);")
        .bind(0, 0, ...tables)
        .raw<string[]>();
      assert.ok(dump);
      return { bookmark: "before-payment", sql: new Blob([dump.join("\n")]).stream() };
    },
    listFiles: async () => [],
    async readFile() {
      assert.fail("This backup has no files.");
    },
    async readObject() {
      assert.fail("This backup has no objects.");
    },
  };
}

// Load the inspected rows before initialize() recreates the stock and gift balance triggers.
export async function loadCopy(path: string, target: D1Database) {
  using copy = new DatabaseSync(path, { readOnly: true });
  const table = z.object({ name: z.string(), sql: z.string() });
  const statements = [target.prepare("PRAGMA defer_foreign_keys=ON")];
  for (const row of copy
    .prepare("SELECT name,sql FROM sqlite_schema WHERE type='table'")
    .iterate()) {
    const { name, sql } = table.parse(row);
    statements.push(target.prepare(sql));
    for (const record of copy.prepare(`SELECT * FROM "${name}"`).iterate()) {
      const values = Object.values(record);
      statements.push(
        target
          .prepare(`INSERT INTO "${name}" VALUES(${values.map(() => "?").join(",")})`)
          .bind(...values),
      );
    }
  }
  await target.batch(statements);
}

/** A site's database and an empty one to restore it into. */
export async function twoDatabases(context: TestContext) {
  const runtime = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      {
        config: {
          name: "site",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "worker.mjs",
            modulesRoot: process.cwd(),
            modules: { "worker.mjs": { type: "esm", contents: "export default {}" } },
          },
          env: {
            DB: { type: "d1", id: "original" },
            RESTORED: { type: "d1", id: "restored" },
          },
        },
      },
    ],
  });
  context.after(() => runtime.dispose());
  return runtime.getBindings<{
    DB: D1Database;
    RESTORED: D1Database;
  }>();
}
