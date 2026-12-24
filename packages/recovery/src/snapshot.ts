import { constants as sqlite, DatabaseSync } from "node:sqlite";

import type { ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

const evidence = ["content_schedules", "payments_paid_events"];
const payments = ["payments_checkouts", "payments_refunds"];

// Each initializer installs its tables together. A rollback can leave the whole group behind.
const checkoutModules = [
  ["customers"],
  ["access_purchases", "access_memberships"],
  ["subscription_agreements", "subscription_periods"],
  ["orders", "orders_actions", "orders_refunds"],
  payments,
  ["payments_paid_events"],
  [
    "commerce_writes",
    "commerce_products",
    "commerce_variants",
    "commerce_prices",
    "commerce_tax",
    "commerce_shipping",
    "commerce_discounts",
    "commerce_stock",
    "commerce_stock_changes",
    "commerce_gift_cards",
    "commerce_gift_changes",
    "commerce_carts",
    "commerce_quotes",
    "commerce_purchases",
  ],
];
export const checkoutTables = new Set(checkoutModules.flat());
const allowed = new Set([...checkoutTables, "site_user", "site_two_factor"]);

/** The Runtime's own releases, pending work and guests. */
const coreModules = ["runtime", "jobs", "guests", "workflow"];
/** Sessions, codes and staff accounts stay out of an archive that developers can open. */
const privateOwners = new Set(["staff", "site", "test"]);
/** Features that are not modules yet also keep secrets, so only their listed tables qualify. */
const unported = new Set(["payments", "commerce", "orders"]);

function owner(table: string) {
  return /^([a-z][a-z0-9]*)_[a-z0-9_]+$/u.exec(table)?.[1];
}

export function isBackupTable(name: string) {
  const module = owner(name);
  return (
    allowed.has(name) ||
    (module !== undefined && !privateOwners.has(module) && !unported.has(module))
  );
}

export function backupTables(
  { config }: ReleaseBuild,
  format: 1 | 2 | 3 | 4 | 5,
  moduleTables: string[] = [],
) {
  const tables: string[] = [];
  const owners = new Set([
    ...coreModules,
    ...(config.modules ?? []).map(({ id }) => id.replaceAll("-", "")),
  ]);
  for (const name of moduleTables) if (owners.has(owner(name) ?? "")) tables.push(name);
  if (config.auth) {
    tables.push("site_user");
    if (format >= 2) tables.push("site_two_factor");
  }
  if (format >= 5) {
    for (const group of checkoutModules) {
      if (group.some((name) => moduleTables.includes(name))) tables.push(...group);
    }
  }
  if (!tables.length) throw new Error("No application tables to export.");
  return [...new Set(tables)];
}

function checkTables(db: DatabaseSync, tables: string[]) {
  const actual = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name<>'sqlite_sequence'")
    .all();
  const names = z.array(z.object({ name: z.string() })).parse(actual);
  if (
    names.length !== tables.length ||
    names.some(({ name }) => !tables.includes(name)) ||
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type NOT IN ('table','index')").get() ||
    db.prepare("SELECT 1 FROM pragma_table_list WHERE type IN ('virtual','shadow')").get() ||
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get()
  )
    throw new Error("The database is incomplete or incompatible with the release.");
}

// Only the native D1 export passes through this connection. A rehearsal never imports SQL.
export async function importSnapshot(
  path: string,
  tables: string[],
  sql: ReadableStream<Uint8Array>,
) {
  using db = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; BEGIN");
  const permits = (table: string | null) => table !== null && tables.includes(table);
  // SQLITE_INNOCUOUS is the SQLite flag for functions allowed in an untrusted schema.
  const innocuous = 0x200000;
  const functions = new Set(
    db
      .prepare("SELECT name FROM pragma_function_list WHERE builtin=1 AND flags & ?")
      .all(innocuous)
      .map(({ name }) => name),
  );
  db.setAuthorizer((action, name, arg, database, source) => {
    if (source || (database && database !== "main")) return sqlite.SQLITE_DENY;
    switch (action) {
      case sqlite.SQLITE_PRAGMA:
        if (name === "defer_foreign_keys" && /^(?:1|true|on)$/iu.test(arg ?? ""))
          return sqlite.SQLITE_OK;
        break;
      case sqlite.SQLITE_CREATE_TABLE:
        if (permits(name) || name === "sqlite_sequence") return sqlite.SQLITE_OK;
        break;
      case sqlite.SQLITE_CREATE_INDEX:
        if (permits(arg)) return sqlite.SQLITE_OK;
        break;
      case sqlite.SQLITE_REINDEX:
        return sqlite.SQLITE_OK;
      case sqlite.SQLITE_UPDATE:
        if (name === "sqlite_master") return sqlite.SQLITE_OK;
        break;
      case sqlite.SQLITE_INSERT:
      case sqlite.SQLITE_READ:
        if (name === "sqlite_master" || permits(name)) return sqlite.SQLITE_OK;
        break;
      case sqlite.SQLITE_FUNCTION:
        if (arg && functions.has(arg.toLowerCase())) return sqlite.SQLITE_OK;
        break;
    }
    return sqlite.SQLITE_DENY;
  });
  try {
    await ingest(db, sql);
  } catch {
    throw new Error("The D1 export is invalid or contains unsupported SQL.");
  }
  db.setAuthorizer(null);
  checkTables(db, tables);
  for (const name of payments) {
    if (tables.includes(name)) db.exec(`UPDATE ${name} SET lease=NULL WHERE lease IS NOT NULL`);
  }
  for (const name of evidence) {
    if (tables.includes(name)) db.exec(`ALTER TABLE ${name} RENAME TO evidence_${name}`);
  }
  db.exec("COMMIT");
}

// D1 separates statements with semicolons. A literal can contain both semicolons and newlines.
async function ingest(db: DatabaseSync, stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const maxStatementLength = 32 * 1024 * 1024;
  let pending = "";
  let quote = "";
  for await (const bytes of stream) {
    const text = decoder.decode(bytes, { stream: true });
    if (text.includes("\0")) throw new Error("Invalid dump");
    let start = 0;
    for (const match of text.matchAll(/['"`;]/gu)) {
      const token = match[0];
      if (quote) {
        if (token === quote) quote = "";
      } else if (token === ";") {
        const statement = pending + text.slice(start, match.index + 1);
        if (statement.length > maxStatementLength) throw new Error("Statement too large");
        db.exec(statement);
        pending = "";
        start = match.index + 1;
      } else quote = token;
    }
    pending += text.slice(start);
    if (pending.length > maxStatementLength) throw new Error("Statement too large");
  }
  if (quote || (pending + decoder.decode()).trim()) throw new Error("Truncated dump");
}

export function inspectSnapshot(path: string, expected: readonly string[]) {
  using db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA trusted_schema=OFF");
  const tables = expected.map((name) => (evidence.includes(name) ? "evidence_" + name : name));
  checkTables(db, tables);
  const counts: Record<string, number> = {};
  for (const name of tables) {
    const count = db.prepare(`SELECT count(*) AS n FROM "${name}"`).get()?.n;
    counts[name] = z.int().nonnegative().parse(count);
  }
  return counts;
}

/** The keys of the files that these modules' rows need, from the queries the Runtime saved. */
export function requiredFiles(path: string, modules: readonly string[]) {
  using db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA trusted_schema=OFF");
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='runtime_files'").get()) return [];
  const saved = z
    .array(z.object({ module: z.string(), query: z.string() }))
    .parse(db.prepare("SELECT module, query FROM runtime_files").all());
  const reads = new Set([
    sqlite.SQLITE_SELECT,
    sqlite.SQLITE_READ,
    sqlite.SQLITE_FUNCTION,
    sqlite.SQLITE_RECURSIVE,
  ]);
  db.setAuthorizer((action) => (reads.has(action) ? sqlite.SQLITE_OK : sqlite.SQLITE_DENY));
  return saved
    .filter(({ module }) => modules.includes(module))
    .flatMap(({ module, query }) =>
      db
        .prepare(query)
        .all()
        .map((row) => `${module}/${z.string().parse(Object.values(row)[0])}`),
    );
}
