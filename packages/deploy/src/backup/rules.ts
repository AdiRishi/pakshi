import * as Schema from "effect/Schema";

const Statements = Schema.Array(Schema.String);

/** What the modules of a Runtime say about their tables: `BackupRules` in the kernel's `Module`. */
export const BackupRules = Schema.Struct({
  without: Schema.Array(Schema.String),
  files: Statements,
  afterwards: Statements,
  withoutKey: Statements,
});
export type BackupRules = typeof BackupRules.Type;

/** The number of migrations of each module. */
export const Migrations = Schema.Record(Schema.String, Schema.Int);

export const AboutRuntime = Schema.Struct({
  version: Schema.String,
  migrations: Migrations,
  rules: BackupRules,
});
