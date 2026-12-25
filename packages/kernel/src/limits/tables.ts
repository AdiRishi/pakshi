import type { Migrations, Module } from "@repo/module/runtime";

const migrations: Migrations = [
  [
    /* What is counted is stored as a keyed hash, because it names people and their networks. */
    `CREATE TABLE pakshi_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_limits_until ON pakshi_limits (until)`,
  ],
];
export const limitsModule: Module = {
  id: "limits",
  migrations,
  backup: { without: ["pakshi_limits"] },
};
