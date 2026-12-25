import type { BackupRules } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { askDatabase, exportDatabase, readAs } from "../cloudflare/database.ts";

/** A file that the records of a site name. */
export const WantedFile = Schema.Struct({ key: Schema.String, bytes: Schema.Int });
export type WantedFile = typeof WantedFile.Type;

const readFileRows = readAs(Schema.Tuple([Schema.String, Schema.Int]));

/** The files that the records name now. */
export const listFiles = Effect.fn("listFiles")(function* (
  database: string,
  { files }: Pick<BackupRules, "files">,
) {
  const now = yield* askDatabase(
    database,
    files.map((sql) => ({ sql })),
  );
  const rows = yield* readFileRows(now.flat());
  return rows.map(([key, bytes]): WantedFile => ({ key, bytes }));
});

const readMoment = readAs(Schema.Tuple([Schema.Int]));

/** The whole database as it is now, at an address that works for an hour. The site waits for it. */
export const exportNow = Effect.fn("exportNow")(function* (database: string) {
  const [rows] = yield* askDatabase(database, [
    { sql: "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER)" },
  ]);
  const [[takenAt] = [0]] = yield* readMoment(rows);
  return { takenAt, address: yield* exportDatabase(database) };
});
