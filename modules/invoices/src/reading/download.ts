import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import {
  Database,
  isOneOf,
  readerFor,
  rowsOf,
  staffReader,
  staffRefusal,
  checkDownload,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";

import type { invoices } from "../contract/index.ts";
import { inBucket } from "../keeping/bucket.ts";
import { findStored, isReady, openPdf, registrationOf, type Stored } from "../keeping/keep.ts";
import { drawPage } from "../page/page.ts";
import { forStaff } from "../texts/staff/index.ts";
import { matching } from "./list.ts";
import { urlOf } from "./named.ts";
import { fileName } from "./one.ts";
import { tableOf } from "./table.ts";

/** A year of a small shop. The file is made while it is sent, so nothing has to hold all of it. */
const most = 1000;
const worksFor = 3_600_000;

type Chosen = InputOf<typeof invoices, "download">["chosen"];

const Found = Schema.Struct({ id: Schema.String });

/** The documents that somebody chose and that are there, the oldest first. One more than allowed. */
export const findChosen = Effect.fnUntraced(function* (chosen: Chosen) {
  const { sql } = yield* Database;
  const { text, values } = "ids" in chosen ? { text: "1", values: [] } : yield* matching(chosen);
  const named = JSON.stringify("ids" in chosen ? chosen.ids : chosen.except);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Found,
    execute: () =>
      sql.unsafe<object>(
        `SELECT id FROM invoices_documents WHERE ${text}
          AND id ${"ids" in chosen ? "IN" : "NOT IN"} (SELECT value FROM json_each(?))
          ORDER BY issued_at, rowid LIMIT ${most + 1}`,
        [...values, named],
      ),
  });
  return (yield* read()).map(({ id }) => id);
});

export const downloadAddress = Effect.fnUntraced(function* ({
  chosen,
}: InputOf<typeof invoices, "download">) {
  const { sql } = yield* Database;
  const ids = yield* findChosen(chosen);
  if (!ids.length) return yield* staffRefusal("not_found", forStaff.said("gone"));
  if (ids.length > most)
    return yield* staffRefusal("out_of_range", forStaff.said("tooMany", { most }));
  const [held] = yield* sql`SELECT 1 FROM invoices_documents WHERE ${isOneOf(sql, "id", ids)}
    AND (copy_bytes IS NULL OR (fiscal IS NOT NULL AND fiscal ->> 'status' <> 'accepted')) LIMIT 1`;
  if (held) return yield* staffRefusal("condition", forStaff.said("notReady"));
  yield* checkDownload(ids.length);
  const secret = newSecret(16);
  const until = (yield* Clock.currentTimeMillis) + worksFor;
  yield* sql`INSERT INTO invoices_downloads (secret, ids, language, until)
    VALUES (${secret}, ${JSON.stringify(ids)}, ${(yield* staffReader).tag}, ${until})`;
  return { url: yield* urlOf(`zip/${secret}`) };
});

/** Forgets the addresses that work no more. */
export const forgetDownloads = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM invoices_downloads WHERE until <= ${yield* Clock.currentTimeMillis}`;
});

const fileFor = Effect.fnUntraced(function* (stored: Stored) {
  const { document } = stored.content;
  return yield* openPdf(stored).pipe(
    Effect.flatMap((file) => inBucket(async () => file.bytes())),
    Effect.map((pdf) => Zip.file(fileName(document.number, "pdf"), pdf, { method: "Store" })),
    // The page has everything that the PDF would have.
    Effect.catchTag(["PrintFailed", "BucketDown"], () =>
      Effect.succeed(
        Zip.file(
          fileName(document.number, "html"),
          drawPage(stored.content.written, registrationOf(stored)),
        ),
      ),
    ),
  );
});

const readDownload = rowsOf(
  Schema.Struct({
    ids: Schema.fromJsonString(Schema.Array(Schema.String)),
    language: Schema.String,
  }),
);

/** The ZIP file of a download with a table of its documents, or `null` once its address works no more. */
export const zipOf = Effect.fnUntraced(function* (secret: string) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* readDownload(sql`SELECT ids, language FROM invoices_downloads
    WHERE secret = ${secret} AND until > ${now}`);
  if (!found) return null;
  const { ids, language } = found;
  const all = yield* findStored(sql`${isOneOf(sql, "id", ids)}`);
  if (!all.every(isReady)) return null;
  const table = tableOf(
    all.map(({ content }) => content.document),
    yield* readerFor(language),
  );
  return yield* Stream.fromIterable(all).pipe(
    Stream.mapEffect(fileFor, { concurrency: 6 }),
    Stream.concat(Stream.succeed(Zip.file("invoices.csv", table))),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.toReadableStreamEffect(),
  );
});
