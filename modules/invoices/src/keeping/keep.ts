import { Bucket, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Registration } from "../contract/index.ts";
import { Kept, KeptText } from "../issuing/kept.ts";
import { drawPage } from "../page/page.ts";
import { Printer } from "../printing/printer.ts";
import { fileOf } from "./files.ts";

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
    execute: () => sql`SELECT id, content, registering, registration, copy_bytes, pdf_bytes
      FROM invoices_documents WHERE ${where} ORDER BY issued_at, rowid`,
  });
  return yield* read();
});

/** Where the PDF of a document is, which is made now if there is none yet. */
export const printed = Effect.fnUntraced(function* (stored: Stored) {
  const { sql } = yield* Database;
  const { id, content, registration } = stored;
  const key = fileOf(content, "pdf");
  if (stored.pdf_bytes !== null) return key;
  const pdf = yield* (yield* Printer).print(yield* drawPage(content.document, registration));
  const bucket = yield* Bucket;
  yield* Effect.promise(() =>
    bucket.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } }),
  );
  yield* sql`UPDATE invoices_documents SET pdf_bytes = ${pdf.byteLength} WHERE id = ${id}`;
  return key;
});

export const openPdf = Effect.fnUntraced(function* (stored: Stored) {
  const key = yield* printed(stored);
  const bucket = yield* Bucket;
  const file = yield* Effect.promise(() => bucket.get(key));
  return file ?? (yield* Effect.die(new Error(`The bucket has lost ${key}.`)));
});

/** Puts a document and its PDF into the bucket. It can run any number of times. */
export const keep = Effect.fn("invoices.keep")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored) return;
  const { content: kept, registration } = stored;
  const isRegistering = stored.registering === 1;
  if (stored.copy_bytes === null) {
    const copy = new TextEncoder().encode(writeCopy({ kept, isRegistering, registration }));
    const bucket = yield* Bucket;
    yield* Effect.promise(() => bucket.put(fileOf(kept, "json"), copy));
    yield* sql`UPDATE invoices_documents SET copy_bytes = ${copy.byteLength} WHERE id = ${id}`;
  }
  if (!isRegistering) yield* printed(stored);
});
