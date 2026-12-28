import { Database, rowsOf, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Fiscalisation, invoices } from "../contract/index.ts";
import { Kept, KeptText } from "../issuing/kept.ts";
import { drawPage } from "../page/page.ts";
import { Printer } from "../printing/printer.ts";
import { inBucket } from "./bucket.ts";
import { copyOf, fileOf } from "./files.ts";
import { reserve } from "./register.ts";
import { nameBucket } from "./restores.ts";

export const Copy = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    kept: Kept,
    fiscal: Schema.NullOr(Fiscalisation),
  }),
);
const writeCopy = Schema.encodeSync(Copy);

const Row = Schema.Struct({
  id: Schema.String,
  content: KeptText,
  is_late: Schema.BooleanFromBit,
  fiscal: Schema.NullOr(Schema.fromJsonString(Fiscalisation)),
  copy_bytes: Schema.NullOr(Schema.Int),
  pdf_bytes: Schema.NullOr(Schema.Int),
});
const read = rowsOf(Row);
export type Stored = typeof Row.Type;
export const registrationOf = ({ fiscal }: Stored) =>
  fiscal?.status === "accepted" ? fiscal.registration : null;
export const awaitsAuthority = ({ fiscal }: Stored) =>
  fiscal !== null && fiscal.status !== "accepted";
export const isReady = (stored: Stored) => stored.copy_bytes !== null && !awaitsAuthority(stored);
export const readySql =
  "(copy_bytes IS NOT NULL AND (fiscal IS NULL OR fiscal ->> 'status' = 'accepted'))";

export const findStored = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  return yield* read(sql`SELECT id, content, is_late, fiscal, copy_bytes, pdf_bytes
      FROM invoices_documents WHERE ${where} ORDER BY issued_at, rowid`);
});

const printed = Effect.fnUntraced(function* (stored: Stored) {
  const { sql } = yield* Database;
  const { id, content } = stored;
  const key = fileOf(content, "pdf");
  if (stored.pdf_bytes !== null) return key;
  const pdf = yield* (yield* Printer).print(drawPage(content.written, registrationOf(stored)));
  const saved = yield* inBucket(
    async (bucket) =>
      (await bucket.put(key, pdf, {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/pdf" },
      })) ?? bucket.head(key),
  );
  if (!saved) return yield* Effect.die(new Error(`The bucket has lost ${key}.`));
  yield* sql`UPDATE invoices_documents SET pdf_bytes = ${saved.size} WHERE id = ${id}`;
  return key;
});

export const openPdf = Effect.fnUntraced(function* (stored: Stored) {
  const key = yield* printed(stored);
  const file = yield* inBucket((bucket) => bucket.get(key));
  return file ?? (yield* Effect.die(new Error(`The bucket has lost ${key}.`)));
});

const rememberCopy = Effect.fnUntraced(function* (stored: Stored, size: number) {
  const { sql } = yield* Database;
  const {
    id,
    content: { once, source, sourceId, document },
    fiscal,
  } = stored;
  const updated = yield* sql`UPDATE invoices_documents SET copy_bytes = ${size} WHERE id = ${id}
    AND copy_bytes IS NULL AND fiscal ->> 'status' IS ${fiscal?.status ?? null} RETURNING is_late`;
  if (updated.length && !awaitsAuthority(stored)) {
    const answers = yield* tell(invoices, "ready", {
      once,
      source,
      sourceId,
      kind: document.kind,
      wasDeferred: updated[0]?.["is_late"] === 1,
    });
    if (answers.some(({ sends }) => sends))
      yield* sql`UPDATE invoices_documents SET is_late = 1 WHERE id = ${id}`;
  }
}, transaction);

/** A slow writer of an earlier revision must never overwrite a later fiscal answer. */
export const archive = Effect.fn("invoices.archive")(function* (stored: Stored) {
  if (stored.copy_bytes !== null) return;
  const { content: kept, fiscal } = stored;
  const copy = new TextEncoder().encode(writeCopy({ version: 1, kept, fiscal }));
  yield* nameBucket;
  yield* reserve(kept);
  yield* inBucket((bucket) =>
    bucket.put(copyOf(kept, fiscal), copy, { onlyIf: { etagDoesNotMatch: "*" } }),
  );
  yield* rememberCopy(stored, copy.byteLength);
});

export const keepDocument = Effect.fnUntraced(function* (stored: Stored) {
  yield* archive(stored);
  return awaitsAuthority(stored) ? null : yield* printed(stored);
});

export const keep = Effect.fn("invoices.keep")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (stored) yield* keepDocument(stored);
});
