import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BackupSource } from "@repo/definition/deployment-api";
import { nights, quoted } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type { BackupCalls } from "../site/asking/runtime-client.ts";
import { BackupFailed, type KnownError } from "./errors.ts";
import { WantedFiles } from "./folder.ts";
import { indexStatements, tableStatements, viewsAndTriggers } from "./tables.ts";

const Marker = Schema.Struct({ id: Schema.String, pages: Schema.Int });
const Header = Schema.Struct({
  ...BackupSource.fields,
  files: WantedFiles,
  missing: Schema.Array(Schema.String),
  release: Schema.Int,
  takenAt: Schema.Int,
  schema: Schema.Array(
    Schema.Struct({ type: Schema.String, name: Schema.String, sql: Schema.String }),
  ),
  tables: Schema.Array(
    Schema.Struct({ name: Schema.String, columns: Schema.Array(Schema.String) }),
  ),
});
const Row = Schema.Tuple([
  Schema.Int,
  Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
]);
const readRow = Schema.decodeSync(Schema.fromJsonString(Row));

export const openCopy = (path: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(path)),
    (database) => Effect.sync(() => database.close()),
  );

/** Rebuilds SQLite on disk, one page at a time. The Worker never has to hold the database. */
export const takeNight = Effect.fnUntraced(
  function* <E extends KnownError, R>(
    runtime: Pick<BackupCalls<E, R>, "readFile">,
    path: string,
    day: string,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const scratch = yield* fs.makeTempDirectoryScoped({ directory: dirname(path) });
    const get = Effect.fnUntraced(function* (key: string, name: string) {
      const local = scratch + "/" + name;
      if (!(yield* runtime.readFile(key, local)))
        return yield* new BackupFailed({
          detail: `There is no complete backup for ${day} UTC. Choose a date in the past week.`,
        });
      const body = yield* fs.readFileString(local);
      yield* fs.remove(local);
      return body;
    });
    const marker = yield* Schema.decodeEffect(Schema.fromJsonString(Marker))(
      yield* get(nights + day + ".json", "marker"),
    );
    const prefix = `${nights}${day}/${marker.id}/`;
    const header = yield* Schema.decodeEffect(Schema.fromJsonString(Header))(
      yield* get(prefix + "database.json", "header"),
    );
    const db = yield* openCopy(path);
    db.exec("PRAGMA foreign_keys = OFF; BEGIN");
    for (const sql of tableStatements(header.schema)) db.exec(sql);
    const statements = header.tables.map(({ name, columns }) =>
      db.prepare(
        `INSERT INTO ${quoted(name)} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ),
    );
    for (let page = 0; page < marker.pages; page++) {
      const text = yield* get(prefix + "records/" + page, "page");
      yield* Effect.try({
        try: () => {
          for (const line of text.split("\n")) {
            if (!line) continue;
            const [index, values] = readRow(line);
            const insert = statements[index];
            if (!insert) throw new Error("The table is unknown.");
            insert.run(...values);
          }
        },
        catch: () =>
          new BackupFailed({ detail: `Page ${page + 1} of the database is unreadable.` }),
      });
    }
    for (const sql of indexStatements(header.schema)) db.exec(sql);
    for (const sql of viewsAndTriggers(header.schema)) db.exec(sql);
    db.exec("COMMIT; PRAGMA foreign_keys = ON");
    if (db.prepare("PRAGMA foreign_key_check").get())
      return yield* new BackupFailed({ detail: "Some records point to missing rows." });
    return header;
  },
  Effect.scoped,
  Effect.catchTag("SchemaError", () =>
    Effect.fail(new BackupFailed({ detail: "The nightly backup is unreadable." })),
  ),
);
