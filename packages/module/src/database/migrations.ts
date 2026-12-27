import type { SiteDefinition } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

import { hash } from "../secrets.ts";
import { Database, type RuleBroken } from "./database.ts";
import { rowsOf } from "./rows.ts";

/**
 * The first entry is migration 1. Never change one that has been released. Add another.
 *
 * A migration only adds: a table, an index, or a column that may be empty or has a default. It never
 * drops, renames or restricts what was there, because older versions of the Runtime go on with the
 * same tables. One answers visitors until a deployment is done, and stays if that fails. Pakshi Cloud
 * goes back to one when a new version turns out to be bad.
 */
export type Migrations = readonly (readonly [string, ...string[]])[];

export interface MigrationsOf {
  /** Permanent. Its migrations belong to this name. */
  readonly id: string;
  readonly migrations: Migrations;
  /** Once installed, storage follows future upgrades even if the site stops using this module. */
  readonly installWhen?: (site: SiteDefinition) => boolean;
  /** For a module by another author. See `checkTables`. */
  readonly tablePrefix?: string;
}

export class MigrationFailed extends Schema.TaggedError<
  MigrationFailed,
  { readonly brand: unique symbol }
>("@repo/module/MigrationFailed")("MigrationFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const Installed = Schema.Struct({
  module: Schema.String,
  number: Schema.Int,
  checksum: Schema.String,
});

const readTables = rowsOf(
  Schema.Struct({
    name: Schema.String,
    tbl_name: Schema.String,
    sql: Schema.NullOr(Schema.String),
  }),
);
const readPointing = rowsOf(Schema.Struct({ name: Schema.String, to: Schema.String }));
const listTables = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* readTables(sql`SELECT name, tbl_name, sql FROM sqlite_schema
    WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`);
  return new Map(rows.map((row) => [`${row.name} ${row.tbl_name} ${row.sql}`, row]));
});

/**
 * Refuses a change of a table, an index or a trigger that isn't the module's own. A later version of
 * Pakshi could need the same name, and then nobody could update the site any more. No table of the
 * module may refer to one of the others either, because SQLite would then keep the rows there.
 */
const checkTables = Effect.fnUntraced(function* (
  before: Effect.Success<typeof listTables>,
  prefix: string,
) {
  const after = yield* listTables;
  const changed = [
    ...[...before].filter(([key]) => !after.has(key)),
    ...[...after].filter(([key]) => !before.has(key)),
  ];
  const foreign = changed
    .flatMap(([, { name, tbl_name: table }]) => [name, table])
    .find((name) => !name.toLowerCase().startsWith(prefix));
  if (foreign !== undefined)
    return yield* new MigrationFailed({
      message: `It touches "${foreign}". A module makes and changes only what has a name that begins with "${prefix}".`,
    });
  const { sql } = yield* Database;
  const [pointing] = yield* readPointing(sql`SELECT own.name, key."table" AS "to"
    FROM sqlite_schema own, pragma_foreign_key_list(own.name) key
    WHERE own.type = 'table' AND substr(lower(own.name), 1, ${prefix.length}) = ${prefix}
      AND substr(lower(key."table"), 1, ${prefix.length}) <> ${prefix} LIMIT 1`);
  if (pointing)
    return yield* new MigrationFailed({
      message: `${pointing.name} refers to the table "${pointing.to}", so nobody could delete a row there any more. Keep the ID without REFERENCES, and delete what is yours at a hook, such as \`accounts.erased\`.`,
    });
});

/** SQLite's own sentence, such as "no such table: rooms". */
function reasonOf(error: MigrationFailed | RuleBroken | SqlError) {
  if (error._tag !== "SqlError") return error.message;
  const { cause } = error.reason;
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Brings Pakshi's own tables up to date. Migrations of a newer version stay as they are. It checks
 * the history of every module before it changes anything, and two that run at once can't apply the
 * same migration twice.
 */
export const migrate = Effect.fn("migrate")(function* (
  modules: readonly MigrationsOf[],
  definition: SiteDefinition | null | "all",
) {
  const { sql, batch, transaction } = yield* Database;
  yield* sql`CREATE TABLE IF NOT EXISTS pakshi_migrations (
    module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL,
    PRIMARY KEY (module, number)) STRICT`;
  const readInstalled = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Installed,
    execute: () => sql`SELECT module, number, checksum FROM pakshi_migrations`,
  });
  const installed = new Map(
    (yield* readInstalled()).map((row) => [`${row.module} ${row.number}`, row.checksum]),
  );
  const pending = [];
  for (const { id: module, migrations, tablePrefix, installWhen } of modules) {
    const requested =
      !installWhen || definition === "all" || (definition && installWhen(definition));
    if (!requested && !installed.has(`${module} 1`)) continue;
    for (const [index, statements] of migrations.entries()) {
      const number = index + 1;
      const checksum = yield* hash(...statements);
      const known = installed.get(`${module} ${number}`);
      if (known === undefined) pending.push({ module, number, statements, checksum, tablePrefix });
      else if (known !== checksum)
        return yield* new MigrationFailed({
          message: `The data of this site is from an early version of Pakshi, and nothing can bring its tables for "${module}" up to date. Delete this site and make another one. On your own computer, delete its folder .pakshi. If you work on Pakshi: migration ${number} was changed after it ran, so add a new one instead.`,
        });
    }
  }
  for (const { module, number, statements, checksum, tablePrefix } of pending) {
    const change = batch([
      // First, so that the primary key stops a second one before it repeats the work.
      sql`INSERT INTO pakshi_migrations VALUES (${module}, ${number}, ${checksum})`,
      ...statements.map((statement) => sql.unsafe<object>(statement)),
    ]);
    const checked =
      tablePrefix === undefined
        ? change
        : transaction(
            Effect.gen(function* () {
              const before = yield* listTables;
              yield* change;
              yield* checkTables(before, tablePrefix);
            }),
          );
    yield* checked.pipe(
      Effect.catchTag("RuleBroken", (broken) =>
        broken.rule.startsWith("pakshi_migrations.") ? Effect.void : Effect.fail(broken),
      ),
      Effect.mapError(
        (cause) =>
          new MigrationFailed({
            message: `Migration ${number} of ${module} failed. ${reasonOf(cause)}`,
            cause,
          }),
      ),
    );
  }
});
