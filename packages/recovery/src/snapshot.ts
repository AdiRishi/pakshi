import { constants as sqlite, DatabaseSync } from "node:sqlite";

import { hasFormFiles } from "@repo/module-plan";
import { recordTable } from "@repo/records";
import type { ReleaseBuild } from "@repo/release-format";
import { schemaTable } from "@repo/schema-plan";
import { z } from "zod";

const formTables = ["forms_revisions", "forms_drafts", "forms_submissions", "forms_inbox"];
const retentionTables = ["forms_retention", "forms_tombstones"];
const journals = ["module_migrations", "migration_backfills"];
const content = [
  "content_environment",
  "content_entries",
  "content_translations",
  "content_revisions",
  "content_schedule",
  "content_links",
];
const media = ["media_assets", "content_media"];
const deliveries = ["email_deliveries", "forms_webhook_deliveries"];
const evidence = [...deliveries, "content_schedule", "payments_paid_events"];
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
const allowed = new Set([
  ...formTables,
  ...retentionTables,
  ...journals,
  ...content,
  schemaTable,
  "collection_release",
  "collection_revisions",
  ...media,
  "forms_uploads",
  ...deliveries,
  ...checkoutTables,
  "site_user",
  "site_two_factor",
]);

export function hasFormRetention(tables: readonly string[]) {
  const present = (name: string) => tables.includes(name);
  const retention = retentionTables.some(present);
  if (!formTables.every(present) || (retention && !retentionTables.every(present)))
    throw new Error("Cannot back up an incomplete Forms schema.");
  return retention;
}

export function isModuleData(name: string) {
  return /^ext_(?:[a-f0-9]{2})+_[a-z][a-z0-9_]*$/u.test(name);
}

export function isBackupTable(name: string) {
  return (
    allowed.has(name) ||
    isModuleData(name) ||
    /^(?:content_live|records)_(?:[a-f0-9]{2})+$/u.test(name)
  );
}

export function backupTables(
  { config }: ReleaseBuild,
  format: 1 | 2 | 3 | 4 | 5,
  moduleTables: string[] = [],
) {
  const tables: string[] = [];
  if (config.extensions) {
    const prefixes = config.extensions.map(
      ({ name }) => "ext_" + Buffer.from(name).toString("hex") + "_",
    );
    for (const name of moduleTables) {
      if (isModuleData(name) && prefixes.some((prefix) => name.startsWith(prefix)))
        tables.push(name);
    }
  }
  if (config.auth) {
    tables.push("site_user");
    if (format >= 2) tables.push("site_two_factor");
  }
  if (config.forms) {
    tables.push(...formTables);
    if (format >= 3) tables.push(...retentionTables);
  }
  if (hasFormFiles(config)) tables.push("forms_uploads");
  if (config.forms?.notify) tables.push("email_deliveries");
  if (config.forms?.webhook) {
    if (format < 3) throw new Error("A Forms webhook requires a complete retention schema.");
    tables.push("forms_webhook_deliveries");
  }
  if (format >= 4 && (config.content || config.data)) tables.push(schemaTable);
  if (config.content) {
    tables.push(...content);
    for (const name of Object.keys(config.content.collections)) {
      tables.push("content_live_" + Buffer.from(name).toString("hex"));
    }
  }
  if (config.media) tables.push(...media);
  if (config.data) tables.push(...Object.keys(config.data.collections).map(recordTable));
  if (format >= 5) {
    for (const group of checkoutModules) {
      if (group.some((name) => moduleTables.includes(name))) tables.push(...group);
    }
  }
  if (format >= 5 && (config.content || config.data)) {
    tables.push("collection_revisions", "collection_release");
    for (const table of moduleTables) {
      if (!isBackupTable(table)) continue;
      if (
        (config.content && table.startsWith("content_live_")) ||
        (config.data && table.startsWith("records_"))
      )
        tables.push(table);
    }
  }
  if (!tables.length) throw new Error("No application tables to export.");
  for (const journal of journals) {
    if (moduleTables.includes(journal)) tables.push(journal);
  }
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
  if (tables.includes("forms_uploads")) {
    db.exec("DELETE FROM forms_uploads WHERE receipt IS NULL");
  }
  if (tables.includes("media_assets")) {
    db.exec("DELETE FROM media_assets WHERE status IN ('staging','discarding')");
  }
  for (const name of [...deliveries, ...payments]) {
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

const attachment = z.object({
  id: z.uuidv4(),
  status: z.literal("ready"),
  receipt: z.string().min(1),
  size: z
    .int()
    .positive()
    .max(8 * 1024 * 1024),
});
const variant = z.strictObject({
  size: z.enum(["small", "large"]),
  type: z.enum(["image/png", "image/jpeg", "image/webp"]),
  width: z.int().positive(),
  height: z.int().positive(),
});
const asset = z.object({
  id: z.uuidv4(),
  status: z.literal("ready"),
  bytes: z
    .int()
    .positive()
    .max(8 * 1024 * 1024),
  small_bytes: z
    .int()
    .positive()
    .max(2 * 1024 * 1024),
  variants: z.string(),
});

export function inspectSnapshot(path: string, expected: readonly string[]) {
  using db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA trusted_schema=OFF");
  const tables = expected.map((name) => (evidence.includes(name) ? "evidence_" + name : name));
  checkTables(db, tables);
  if (tables.includes("collection_revisions")) {
    const sources = db.prepare(`SELECT DISTINCT source FROM ${schemaTable}`).all();
    for (const row of sources) {
      if (!tables.includes(z.string().parse(row.source)))
        throw new Error("The export omitted a retained collection.");
    }
  }
  const counts: Record<string, number> = {};
  for (const name of tables) {
    const count = db.prepare(`SELECT count(*) AS n FROM "${name}"`).get()?.n;
    counts[name] = z.int().nonnegative().parse(count);
  }
  const objects = new Map<string, number | null>();
  if (tables.includes("forms_uploads")) {
    for (const row of db.prepare("SELECT id, status, receipt, size FROM forms_uploads").iterate()) {
      const { id, size } = attachment.parse(row);
      objects.set("forms/" + id, size);
    }
  }
  if (tables.includes("media_assets")) {
    if (
      db
        .prepare(
          "SELECT 1 FROM content_media WHERE NOT EXISTS (SELECT 1 FROM media_assets WHERE id=asset)",
        )
        .get()
    )
      throw new Error("Published media is missing.");
    for (const row of db.prepare("SELECT * FROM media_assets").iterate()) {
      const { id, bytes, small_bytes, variants } = asset.parse(row);
      const sizes = z
        .array(variant)
        .parse(JSON.parse(variants))
        .map((v) => v.size);
      if (sizes.join() !== "small" && sizes.join() !== "small,large")
        throw new Error("Invalid media variants.");
      const base = "media/" + id + "/";
      objects.set(base + "original", bytes);
      objects.set(base + "small", small_bytes);
      if (sizes.includes("large")) objects.set(base + "large", null);
    }
  }
  return { counts, objects };
}
