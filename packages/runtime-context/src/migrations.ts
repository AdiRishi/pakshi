import type { D1Database } from "@cloudflare/workers-types";
import { tablePrefix } from "@pakshi/runtime";

type Database = Pick<D1Database, "prepare" | "batch">;

export interface ModuleMigrations {
  readonly module: string;
  /** The first entry is migration 1. */
  readonly migrations: readonly (readonly [string, ...string[]])[];
}

export class MigrationError extends Error {
  readonly _tag = "MigrationError";

  constructor(module: string, number: number, reason: string, options?: ErrorOptions) {
    super(`Migration ${number} of ${module}: ${reason}`, options);
  }
}

async function checksum(statements: readonly string[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(statements));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

const changed = "It differs from the installed one. Append a new migration instead.";

async function apply(
  db: Database,
  module: string,
  number: number,
  statements: readonly string[],
  digest: string,
) {
  try {
    // The primary key stops a second installer before it can repeat the SQL.
    await db.batch([
      db.prepare("INSERT INTO runtime_migrations VALUES (?,?,?)").bind(module, number, digest),
      ...statements.map((sql) => db.prepare(sql)),
    ]);
  } catch (cause) {
    const installed = await db
      .prepare("SELECT checksum FROM runtime_migrations WHERE module=? AND number=?")
      .bind(module, number)
      .first<string>("checksum");
    if (installed === null) throw new MigrationError(module, number, "It failed.", { cause });
    if (installed !== digest) throw new MigrationError(module, number, changed);
  }
}

/**
 * A backup leaves out a module's private tables but keeps the record of its migrations. Makes the
 * tables again, empty, in a database restored from one.
 */
async function restorePrivateTables(
  db: Database,
  module: string,
  installed: ModuleMigrations["migrations"],
) {
  const prefix = tablePrefix(module) + "private_";
  const [first, ...others] = installed.flat().filter((sql) => sql.includes(prefix));
  if (!first) return;
  const missing = async () =>
    !(await db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND substr(name, 1, ?)=?")
      .bind(prefix.length, prefix)
      .first());
  if (!(await missing())) return;
  try {
    await db.batch([first, ...others].map((sql) => db.prepare(sql)));
  } catch (cause) {
    // Another installer may have made them first.
    if (await missing())
      throw new MigrationError(module, installed.length, "Its private tables are missing.", {
        cause,
      });
  }
}

/** Checks every module's history before any of them changes. */
export async function prepareMigrations(db: Database, modules: readonly ModuleMigrations[]) {
  await db
    .prepare(`CREATE TABLE IF NOT EXISTS runtime_migrations (
      module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL,
      PRIMARY KEY (module, number)
    ) STRICT`)
    .run();
  const { results } = await db
    .prepare("SELECT module, number, checksum FROM runtime_migrations")
    .all<{ module: string; number: number; checksum: string }>();
  const history = Map.groupBy(results, ({ module }) => module);
  const pending: (() => Promise<void>)[] = [];
  for (const { module, migrations } of modules) {
    const installed = new Map(history.get(module)?.map((row) => [row.number, row.checksum]));
    for (const number of installed.keys())
      if (number > migrations.length)
        throw new MigrationError(
          module,
          number,
          "The installed module is newer. Use a version that includes this migration.",
        );
    if (installed.size)
      pending.push(() => restorePrivateTables(db, module, migrations.slice(0, installed.size)));
    for (const [index, statements] of migrations.entries()) {
      const number = index + 1;
      const digest = await checksum(statements);
      const recorded = installed.get(number);
      if (recorded === undefined) pending.push(() => apply(db, module, number, statements, digest));
      else if (recorded !== digest) throw new MigrationError(module, number, changed);
    }
  }
  return async () => {
    for (const run of pending) await run();
  };
}
