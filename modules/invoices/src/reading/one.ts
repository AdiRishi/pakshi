import { placeInWords } from "@repo/addresses/world";
import type { InputOf } from "@repo/module/contract";
import {
  Database,
  isOneOf,
  Jobs,
  Refusal,
  staffReader,
  staffRefusal,
  log,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { invoices } from "../contract/index.ts";
import { catchUp } from "../issuing/catch-up.ts";
import { isReplaced } from "../issuing/replaced.ts";
import { keepJob } from "../jobs.ts";
import { findStored, keepDocument } from "../keeping/keep.ts";
import { drawPage } from "../page/page.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findListed } from "./list.ts";
import { findNamed, urlOf } from "./named.ts";

type Input<Name extends keyof (typeof invoices)["operations"]> = InputOf<typeof invoices, Name>;

export const documentsAbout = Effect.fnUntraced(function* ({ source, sourceId }: Input<"about">) {
  const { sql } = yield* Database;
  return yield* findNamed(sql`source = ${source} AND source_id = ${sourceId}`);
});

export const copies = Effect.fnUntraced(function* ({ source, ids }: Input<"copies">) {
  const { sql } = yield* Database;
  const found = yield* findStored(sql`source = ${source} AND ${isOneOf(sql, "source_id", ids)}`);
  return found.map(({ content }) => content.document);
});

export const issuedBetween = Effect.fnUntraced(function* ({
  source,
  from,
  until,
}: Input<"issued_between">) {
  const { sql } = yield* Database;
  const found = yield* findStored(sql`issued_at BETWEEN ${from} AND ${until}
    AND source = ${source} AND kind = 'invoice'`);
  return found.map(({ content: { sourceId, sourceAttempt, document } }) => ({
    sourceId,
    sourceAttempt: sourceAttempt ?? null,
    number: document.number,
    title: document.lines.map(({ title }) => title).join(", "),
    buyer: document.buyer.name,
  }));
});

export const showDocument = Effect.fnUntraced(function* ({ id }: Input<"get">) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored) return yield* staffRefusal("not_found", forStaff.said("gone"));
  const { content, registration, registering, is_late } = stored;
  const { secret, source, sourceId, document } = content;
  const { kind, number } = document;
  const isRegistering = registering === 1;
  const [newer] = yield* sql`SELECT 1 FROM invoices_documents d
    WHERE id = ${id} AND kind = 'invoice' AND ${isReplaced(sql)}`;
  return {
    id,
    kind,
    number,
    url: yield* urlOf(secret),
    source,
    sourceId,
    issuerId: content.issuerId,
    sourceAttempt: content.sourceAttempt ?? null,
    isArchived: stored.copy_bytes !== null,
    isReady: stored.copy_bytes !== null && !isRegistering,
    document,
    place: placeInWords(document.place, yield* staffReader),
    html: drawPage(content.written, registration),
    registration,
    isRegistering,
    isLate: is_late === 1,
    isReplaced: newer !== undefined,
    related: yield* findListed(sql`source = ${source} AND source_id = ${sourceId} AND id <> ${id}`),
  };
});

/** A number can have a "/", and a file can't. */
export const fileName = (number: string, end: "html" | "pdf") =>
  `${number.replaceAll(/[^\p{L}\d.-]+/gu, "-")}.${end}`;

const withoutIt = (error: Error) =>
  Effect.as(log.warning("An email goes out without its document", error), null);

/**
 * Nobody waits for a document while its bucket or the browser is down. The email then has the link
 * alone, or nothing if the document has no number yet. The copy is in the bucket before anybody has
 * the document, or a rewind could give its number to somebody else.
 */
export const forEmail = Effect.fnUntraced(function* ({ once }: Input<"attach">) {
  yield* catchUp.pipe(Effect.catchTag("BucketDown", withoutIt));
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`once = ${once}`);
  if (!stored) return null;
  const { secret, document } = stored.content;
  const { kind, number } = document;
  const file = yield* keepDocument(stored).pipe(
    Effect.map((key) =>
      key === null ? null : { name: fileName(number, "pdf"), type: "application/pdf", key },
    ),
    Effect.catchTag(["PrintFailed", "BucketDown"], withoutIt),
  );
  return { id: stored.id, kind, number, url: yield* urlOf(secret), file };
});

/** What an authority gave belongs on the document, so the file is made with it. */
export const saveRegistration = Effect.fnUntraced(function* ({
  id,
  number,
  code,
}: Input<"registered">) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored)
    return yield* new Refusal({ code: "not_found", message: `There is no document ${id}.` });
  // The buyer can have the file already, and an authority says the same when it is asked again.
  if (stored.registration) return;
  yield* sql`UPDATE invoices_documents SET registration = ${JSON.stringify({ number, code })},
    registering = 0, copy_bytes = NULL, pdf_bytes = NULL WHERE id = ${id}`;
  yield* yield* (yield* Jobs).save(
    keepJob,
    { id, number: stored.content.document.number },
    { key: id },
  );
});
