import type { D1Database } from "@cloudflare/workers-types";

type Database = Pick<D1Database, "prepare" | "batch">;

export interface ModuleMigrations {
  readonly module: string;
  /** The first entry is migration 1. */
  readonly migrations: readonly (readonly [string, ...string[]])[];
  readonly privateMigrations?: ModuleMigrations["migrations"];
}

/**
 * Where a kind of migration is recorded. A backup leaves out the private tables and their record,
 * so all private migrations run again in a restored database.
 */
interface Journal {
  readonly table: "runtime_migrations" | "runtime_private_migrations";
  readonly title: string;
  readonly of: (module: ModuleMigrations) => ModuleMigrations["migrations"];
}
const journals: readonly Journal[] = [
  { table: "runtime_migrations", title: "Migration", of: ({ migrations }) => migrations },
  {
    table: "runtime_private_migrations",
    title: "Private migration",
    of: ({ privateMigrations = [] }) => privateMigrations,
  },
];

export class MigrationError extends Error {
  readonly _tag = "MigrationError";
}

async function checksum(statements: readonly string[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(statements));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

const changed = "It differs from the installed one. Append a new migration instead.";

/** Checks one journal of every module, and returns what still has to run. */
async function pendingIn(
  db: Database,
  { table, title, of }: Journal,
  modules: readonly ModuleMigrations[],
) {
  const problem = (module: string, number: number, reason: string, options?: ErrorOptions) =>
    new MigrationError(`${title} ${number} of ${module}: ${reason}`, options);

  async function apply(
    module: string,
    number: number,
    statements: readonly string[],
    digest: string,
  ) {
    try {
      // The primary key stops a second installer before it can repeat the SQL.
      await db.batch([
        db.prepare(`INSERT INTO ${table} VALUES (?,?,?)`).bind(module, number, digest),
        ...statements.map((sql) => db.prepare(sql)),
      ]);
    } catch (cause) {
      const installed = await db
        .prepare(`SELECT checksum FROM ${table} WHERE module=? AND number=?`)
        .bind(module, number)
        .first<string>("checksum");
      if (installed === null) throw problem(module, number, "It failed.", { cause });
      if (installed !== digest) throw problem(module, number, changed);
    }
  }

  await db
    .prepare(`CREATE TABLE IF NOT EXISTS ${table} (
      module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL,
      PRIMARY KEY (module, number)
    ) STRICT`)
    .run();
  const { results } = await db
    .prepare(`SELECT module, number, checksum FROM ${table}`)
    .all<{ module: string; number: number; checksum: string }>();
  const history = Map.groupBy(results, ({ module }) => module);
  const pending: (() => Promise<void>)[] = [];
  for (const entry of modules) {
    const { module } = entry;
    const migrations = of(entry);
    const installed = new Map(history.get(module)?.map((row) => [row.number, row.checksum]));
    for (const number of installed.keys())
      if (number > migrations.length)
        throw problem(
          module,
          number,
          "The installed module is newer. Use a version that includes this migration.",
        );
    for (const [index, statements] of migrations.entries()) {
      const number = index + 1;
      const digest = await checksum(statements);
      const recorded = installed.get(number);
      if (recorded === undefined) pending.push(() => apply(module, number, statements, digest));
      else if (recorded !== digest) throw problem(module, number, changed);
    }
  }
  return pending;
}

/** Checks every module's history before any of them changes. */
export async function prepareMigrations(db: Database, modules: readonly ModuleMigrations[]) {
  const pending: (() => Promise<void>)[] = [];
  for (const journal of journals) pending.push(...(await pendingIn(db, journal, modules)));
  return async () => {
    for (const run of pending) await run();
  };
}
