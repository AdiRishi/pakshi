import { placeInWords } from "@repo/addresses/world";
import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, staffReader, staffRefusal, log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { invoices } from "../contract/index.ts";
import { catchUp } from "../issuing/catch-up.ts";
import { isReplaced } from "../issuing/replaced.ts";
import {
  awaitsAuthority,
  findStored,
  keepDocument,
  registrationOf,
  isReady,
} from "../keeping/keep.ts";
import { drawPage } from "../page/page.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findListed } from "./list.ts";
import { findNamed, urlOf } from "./named.ts";

type Input<Name extends keyof (typeof invoices)["operations"]> = InputOf<typeof invoices, Name>;

export const documentsAbout = Effect.fnUntraced(function* ({ source, sourceId }: Input<"about">) {
  const { sql } = yield* Database;
  return yield* findNamed(sql`source = ${source} AND source_id = ${sourceId}`);
});

export const available = Effect.fnUntraced(function* ({ source, sourceId }: Input<"available">) {
  const { sql } = yield* Database;
  return yield* findNamed(sql`source = ${source} AND source_id = ${sourceId}
    AND copy_bytes IS NOT NULL AND (fiscal IS NULL OR fiscal ->> 'status' = 'accepted')`);
});

export const copies = Effect.fnUntraced(function* ({ source, ids }: Input<"copies">) {
  const { sql } = yield* Database;
  const found = yield* findStored(sql`source = ${source} AND ${isOneOf(sql, "source_id", ids)}`);
  return found.filter(isReady).map(({ content }) => content.document);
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
  const { content, is_late } = stored;
  const registration = registrationOf(stored);
  const { secret, source, sourceId, document } = content;
  const { kind, number } = document;
  const isRegistering = awaitsAuthority(stored);
  const [newer] = yield* sql`SELECT 1 FROM invoices_documents d
    WHERE id = ${id} AND kind = 'invoice' AND ${isReplaced(sql)}`;
  return {
    id,
    kind,
    number,
    url: yield* urlOf(secret),
    source,
    sourceId,
    issuerId: content.issuer.id,
    sourceAttempt: content.sourceAttempt ?? null,
    isArchived: stored.copy_bytes !== null,
    isReady: isReady(stored),
    fiscalisation: stored.fiscal,
    document,
    place: placeInWords(document.place, yield* staffReader),
    html: isReady(stored) ? drawPage(content.written, registration) : "",
    registration,
    isRegistering,
    isLate: is_late,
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
  if (!file && !isReady(stored)) {
    const [current] = yield* findStored(sql`id = ${stored.id}`);
    if (!current || !isReady(current)) {
      yield* sql`UPDATE invoices_documents SET is_late = 1 WHERE id = ${stored.id}`;
      return null;
    }
  }
  return { id: stored.id, kind, number, url: yield* urlOf(secret), file };
});
