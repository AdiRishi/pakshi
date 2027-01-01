import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { readMigrationsSql } from "@repo/definition/hosting";
import { allBackupRules } from "@repo/kernel";

import { tableExists } from "../has-table.ts";
import { modules } from "../modules.ts";

export const supportedBy = (available: typeof modules) => ({
  migrations: Object.fromEntries(available.map(({ id, migrations }) => [id, migrations.length])),
  without: allBackupRules(available).without,
});

export function backupSource(storage: DurableObjectStorage) {
  if (!tableExists(storage, "pakshi_migrations"))
    return { migrations: {}, rules: allBackupRules([]) };
  const migrations = Object.fromEntries(
    storage.sql.exec(readMigrationsSql).raw<[string, number]>(),
  );
  const installed = modules.filter(
    (part) => !part.migrations.length || Object.hasOwn(migrations, part.id),
  );
  return { migrations, rules: allBackupRules(installed) };
}

export const wantedFiles = (storage: DurableObjectStorage, queries: readonly string[]) =>
  queries.flatMap((sql) =>
    Array.from(storage.sql.exec(sql).raw<[string, number]>(), ([key, bytes]) => ({ key, bytes })),
  );
