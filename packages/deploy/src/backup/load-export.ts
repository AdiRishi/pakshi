import { DatabaseSync } from "node:sqlite";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Stream from "effect/Stream";

import { BackupFailed } from "./errors.ts";

/**
 * Downloads an export of D1 into a new SQLite file, row by row, because the whole can be larger than
 * this computer's memory.
 */
export const loadExport = Effect.fn("loadExport")(
  function* (address: string, path: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(path, { force: true });
    yield* fs.writeFileString(path, "", { mode: 0o600 });
    // Rows come before those that they point at.
    const copy = yield* Effect.acquireRelease(
      Effect.sync(() => new DatabaseSync(path, { enableForeignKeyConstraints: false })),
      (opened) => Effect.sync(() => opened.close()),
    );
    copy.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; BEGIN");

    const { stream } = yield* HttpClient.filterStatusOk(yield* HttpClient.HttpClient).get(address);
    let schema = "";
    yield* stream.pipe(
      Stream.decodeText,
      Stream.splitLines,
      Stream.runForEachArray((lines) =>
        Effect.try({
          try: () => {
            for (const line of lines) {
              // D1 writes each row as one line, and only the statements of the schema can have more.
              if (!line.startsWith('INSERT INTO "')) {
                schema += `${line}\n`;
                continue;
              }
              copy.exec(schema);
              schema = "";
              // SQLite stops reading a statement at this character, which a text can have.
              copy.exec(line.replaceAll("\0", "'||char(0)||'"));
            }
          },
          catch: (error) =>
            new BackupFailed({ detail: `The copy can't be saved: ${String(error)}.` }),
        }),
      ),
    );
    copy.exec(schema);
    copy.exec("COMMIT");
  },
  Effect.scoped,
  // Visitors have waited for this export, so a connection that breaks must not waste it.
  Effect.retry({ while: ({ _tag }) => _tag === "HttpClientError", times: 5 }),
  Effect.catchTag("HttpClientError", () =>
    Effect.fail(new BackupFailed({ detail: "The connection broke during the download." })),
  ),
);
