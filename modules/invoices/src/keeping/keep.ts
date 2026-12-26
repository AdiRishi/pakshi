import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Registration } from "../contract/index.ts";
import { Kept, KeptText } from "../issuing/kept.ts";
import { drawPage } from "../page/page.ts";
import { Printer } from "../printing/printer.ts";
import { inBucket } from "./bucket.ts";
import { fileOf } from "./files.ts";
import { nameBucket } from "./restores.ts";

/** The copy of a document in the bucket. */
export const Copy = Schema.fromJsonString(
  Schema.Struct({
    kept: Kept,
    isRegistering: Schema.Boolean,
    registration: Schema.NullOr(Registration),
  }),
);
const writeCopy = Schema.encodeSync(Copy);

const Row = Schema.Struct({
  id: Schema.String,
  content: KeptText,
  is_late: Schema.Int,
  registering: Schema.Int,
  registration: Schema.NullOr(Schema.fromJsonString(Registration)),
  copy_bytes: Schema.NullOr(Schema.Int),
  pdf_bytes: Schema.NullOr(Schema.Int),
});
export type Stored = typeof Row.Type;

/** Documents with all that is known about them, the oldest first. */
export const findStored = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT id, content, is_late, registering, registration, copy_bytes, pdf_bytes
      FROM invoices_documents WHERE ${where} ORDER BY issued_at, rowid`,
  });
  return yield* read();
});

/** Where the PDF of a document is, which is made now if there is none yet. */
const printed = Effect.fnUntraced(function* (stored: Stored) {
  const { sql } = yield* Database;
  const { id, content, registration } = stored;
  const key = fileOf(content, "pdf");
  if (stored.pdf_bytes !== null) return key;
  const pdf = yield* (yield* Printer).print(drawPage(content.written, registration));
  yield* inBucket((bucket) =>
    bucket.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } }),
  );
  yield* sql`UPDATE invoices_documents SET pdf_bytes = ${pdf.byteLength} WHERE id = ${id}`;
  return key;
});

export const openPdf = Effect.fnUntraced(function* (stored: Stored) {
  const key = yield* printed(stored);
  const file = yield* inBucket((bucket) => bucket.get(key));
  return file ?? (yield* Effect.die(new Error(`The bucket has lost ${key}.`)));
});

/** Without the copy, a rewind could give the number to somebody else, so it comes before all else. */
const copied = Effect.fnUntraced(function* (stored: Stored) {
  if (stored.copy_bytes !== null) return;
  const { sql } = yield* Database;
  const { id, content: kept, registration } = stored;
  const isRegistering = stored.registering === 1;
  const copy = new TextEncoder().encode(writeCopy({ kept, isRegistering, registration }));
  yield* nameBucket;
  yield* inBucket((bucket) => bucket.put(fileOf(kept, "json"), copy));
  yield* sql`UPDATE invoices_documents SET copy_bytes = ${copy.byteLength} WHERE id = ${id}`;
});

/**
 * Puts a document and its PDF into the bucket, and says where the PDF is. `null` while an authority
 * has to register it first. It can run any number of times.
 */
export const keepDocument = Effect.fnUntraced(function* (stored: Stored) {
  yield* copied(stored);
  return stored.registering === 1 ? null : yield* printed(stored);
});

export const keep = Effect.fn("invoices.keep")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (stored) yield* keepDocument(stored);
});
