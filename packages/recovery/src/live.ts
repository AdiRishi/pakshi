import { chmodSync, mkdtempDisposableSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openRun } from "@repo/workflow-protocol";
import { z } from "zod";

import { requestLimit } from "./cloudflare.ts";
import { copyArchive } from "./index.ts";

const tableRows = z.array(z.object({ name: z.string(), sql: z.string() }));
const indexRows = z.array(z.object({ sql: z.string() }));
const columnRows = z.array(z.object({ name: z.string() }));
const found = z.array(z.object({ name: z.string() }));
const row = z.record(z.string(), z.string());
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** D1 refuses a statement above 100,000 bytes. The rest of a row's statement is short. */
const longest = 60_000;
/** In characters, which take up to three bytes each. A quote takes two. */
const pieceLength = 20_000;

/** Holds the pieces of long values until their row is written. */
const parts = "runtime_parts";

function* pieces(text: string) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + pieceLength, text.length);
    // Half of a surrogate pair is not a character.
    if (/[\uD800-\uDBFF]/u.test(text[end - 1] ?? "")) end--;
    yield text.slice(start, end);
    start = end;
  }
}

const deployments = z.object({ last: z.int().nullable() });
const count = z.object({ count: z.int() });
const missed = z.array(z.object({ module: z.string(), name: z.string() }));

/**
 * Gets the rows ready for a live site, and says what runs again. An open workflow run ends,
 * because only Cloudflare knew how far it was. A cancelled deployment names the archive, so that
 * a restore that stopped can be told from a site that went live.
 */
function wake(db: DatabaseSync, environment: string, mark: string) {
  const has = (table: string) =>
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table) !==
    undefined;
  if (has("evidence_content_schedules"))
    db.exec("ALTER TABLE evidence_content_schedules RENAME TO content_schedules");
  const { last } = deployments.parse(
    db.prepare("SELECT max(number) AS last FROM runtime_deployments").get(),
  );
  const deployment = (last ?? 0) + 1;
  db.exec("DELETE FROM runtime_deployments WHERE status<>'active'");
  db.prepare("INSERT INTO runtime_deployments VALUES (?, ?, 'backup', 'cancelled')").run(
    mark,
    deployment,
  );
  const ended = db.prepare(`UPDATE workflow_runs SET status = 'missing_code' WHERE ${openRun}`);
  const runs = Number(ended.run().changes);
  for (const table of ["workflow_runs", "workflow_outputs", "workflow_signals"])
    db.prepare(`UPDATE ${table} SET environment = ?`).run(environment);
  db.exec(`DELETE FROM workflow_catalogue;
    -- The queue had these, and the archive has no queue.
    INSERT OR IGNORE INTO jobs_saved (id, module, name, payload, due_at, revision, saved_at)
      SELECT id, module, name, payload, failed_at, lower(hex(randomblob(16))), failed_at
      FROM jobs_failures WHERE status = 'retrying';
    DELETE FROM jobs_failures WHERE status = 'retrying'`);
  const jobs = count.parse(db.prepare("SELECT count(*) AS count FROM jobs_saved").get()).count;
  const schedules = missed
    .parse(
      db
        .prepare("SELECT module, name FROM jobs_schedules WHERE next_at <= ? ORDER BY module, name")
        .all(new Date().toISOString()),
    )
    .map(({ module, name }) => `${module}/${name}`);
  return { deployment, runs, jobs, schedules };
}

/** Moves the longest values of a row out of its statement, until that is short enough. */
function fit(values: readonly string[]) {
  const given = [...values];
  const long: { text: string; binary: boolean }[] = [];
  const sizes = values.map((value) => Buffer.byteLength(value));
  let total = sizes.reduce((sum, size) => sum + size, 0);
  while (total > longest) {
    const size = Math.max(...sizes);
    const index = sizes.indexOf(size);
    const value = given[index] ?? "";
    const binary = value.startsWith("X");
    long.push({ binary, text: value.slice(binary ? 2 : 1, -1).replaceAll("''", "'") });
    const joined = `SELECT group_concat(piece, '' ORDER BY rowid) FROM ${parts} WHERE value = ${long.length}`;
    given[index] = binary ? `unhex((${joined}))` : `(${joined})`;
    sizes[index] = 0;
    total -= size;
  }
  return { given, long };
}

/** Writes the database as SQL that D1 can import in one piece. */
function writeSql(db: DatabaseSync, file: string) {
  const tables = tableRows.parse(
    db
      .prepare(
        "SELECT name, sql FROM sqlite_schema WHERE type='table' AND name<>'sqlite_sequence' ORDER BY rowid",
      )
      .all(),
  );
  const indexes = indexRows.parse(
    db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND sql IS NOT NULL").all(),
  );
  writeFileSync(file, "PRAGMA defer_foreign_keys=TRUE;\n", { flag: "wx", mode: 0o600 });
  let waiting = "";
  const write = (statement: string) => {
    waiting += statement + ";\n";
    if (waiting.length < 1024 * 1024) return;
    appendFileSync(file, waiting);
    waiting = "";
  };
  write(`CREATE TABLE ${parts} (value INTEGER NOT NULL, piece TEXT NOT NULL) STRICT`);
  // A foreign key can need an index of the table that it points at.
  for (const { sql } of [...tables, ...indexes]) write(sql);
  for (const { name } of tables) {
    const table = quoted(name);
    const columns = columnRows
      .parse(db.prepare("SELECT name FROM pragma_table_info(?)").all(name))
      .map((column) => quoted(column.name));
    // SQLite writes each value as a literal that reads back as the same value and type.
    const read = db.prepare(
      `SELECT ${columns.map((column) => `quote(${column}) AS ${column}`).join(", ")} FROM ${table}`,
    );
    for (const entry of read.iterate()) {
      const { given, long } = fit(Object.values(row.parse(entry)));
      for (const [index, { text }] of long.entries())
        for (const piece of pieces(text))
          write(`INSERT INTO ${parts} VALUES (${index + 1}, ${literal(piece)})`);
      write(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${given.join(",")})`);
      if (long.length) write(`DELETE FROM ${parts}`);
    }
  }
  write(`DROP TABLE ${parts}`);
  appendFileSync(file, waiting);
}

/** Where a backup goes. */
export interface LiveStore {
  query(sql: string): Promise<readonly unknown[]>;
  /** Runs all of the file's statements or none. */
  importSql(file: string): Promise<void>;
  listFiles(): Promise<readonly { readonly key: string }[]>;
  writeFile(key: string, path: string): Promise<void>;
}

/** Whether the database is new. Fails unless it has this archive and has never been live with it. */
async function isEmpty({ query }: Pick<LiveStore, "query">, mark: string) {
  const tables = found.parse(
    await query(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'",
    ),
  );
  if (!tables.length) return true;
  const [loaded] = tables.some(({ name }) => name === "runtime_deployments")
    ? await query(`SELECT 1 FROM runtime_deployments AS loaded WHERE version = '${mark}'
        AND NOT EXISTS (SELECT 1 FROM runtime_deployments
          WHERE status = 'active' AND number > loaded.number)`)
    : [];
  if (loaded) return false;
  throw new Error(
    "The site has data, and a restore never overwrites any. Nothing was changed. To look at the backup beside the site, restore it under another --name with --simulate-email, so that the copy sends no real email. See pnpm exec pakshi docs recover-a-site.",
  );
}

/**
 * Checks an archive and prepares it for a live site with this environment. Dispose of it
 * afterwards, because it holds private data.
 */
export async function openArchive(archive: string, environment: string) {
  const temporary = mkdtempDisposableSync(join(tmpdir(), "pakshi-restore-"));
  const remove = () => temporary.remove();
  // Also when somebody stops the command.
  process.once("exit", remove);
  const dispose = () => {
    process.off("exit", remove);
    remove();
  };
  try {
    const directory = join(temporary.path, "archive");
    const { report, build, files, database, digest } = await copyArchive({ archive, directory });
    chmodSync(database, 0o600);
    using db = new DatabaseSync(database, { enableForeignKeyConstraints: false });
    const mark = "backup:" + digest;
    const woken = wake(db, environment, mark);
    const sql = join(temporary.path, "database.sql");
    writeSql(db, sql);
    return {
      ...woken,
      report,
      build,
      /** Fails if the site has any other data. */
      check: (store: Pick<LiveStore, "query">) => isEmpty(store, mark),
      async load(store: LiveStore, progress: (line: string) => void) {
        const there = new Set((await store.listFiles()).map(({ key }) => key));
        const missing = files.filter(({ key }) => !there.has(key));
        const { requests, minutes } = requestLimit;
        if (missing.length)
          progress(
            `Saving ${missing.length === 1 ? "1 file" : missing.length + " files"}.${missing.length > requests ? ` Cloudflare allows about ${requests} in ${minutes} minutes, so this takes a while.` : ""}`,
          );
        while (missing.length)
          await Promise.all(
            missing.splice(0, 8).map(({ key, path }) => store.writeFile(key, path)),
          );
        if (!(await isEmpty(store, mark))) return;
        progress("Loading the records.");
        await store.importSql(sql);
      },
      [Symbol.dispose]: dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
export type LiveArchive = Awaited<ReturnType<typeof openArchive>>;
