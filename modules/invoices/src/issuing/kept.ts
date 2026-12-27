import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Document } from "../contract/document.ts";
import { Written } from "../page/written.ts";

/**
 * All that is known about a document since it was issued. The database and the bucket both have it, so
 * each can be made again from the other.
 */
export const Kept = Schema.Struct({
  id: Schema.String,
  /** See `issue` in the contract. */
  once: Schema.String,
  /** Whoever knows it can open the page. */
  secret: Schema.String,
  source: Schema.String,
  sourceId: Schema.String,
  sourceAttempt: Schema.optionalKey(Schema.String),
  issuerId: Schema.String,
  /** Its place in the series of the issuer. */
  prefix: Schema.String,
  count: Schema.Int,
  issuedAt: Schema.Int,
  /** The first day on which it may be deleted. */
  keepUntil: Schema.String,
  document: Document,
  written: Written,
});
export type Kept = typeof Kept.Type;

export const KeptText = Schema.fromJsonString(Kept);
const write = Schema.encodeSync(KeptText);

/** Saves a document as it was issued. It has its number already. */
export const saveKept = Effect.fnUntraced(function* (
  kept: Kept,
  more: {
    readonly is_late: 0 | 1;
    readonly registering: 0 | 1;
    readonly registration: string | null;
    readonly copy_bytes: number | null;
    readonly pdf_bytes: number | null;
  },
) {
  const { sql } = yield* Database;
  const { id, once, secret, source, sourceId, issuerId, prefix, count, document } = kept;
  const { kind, number, currency, net, gross, lines, seller, buyer, issuedOn } = document;
  yield* sql`INSERT INTO invoices_documents ${sql.insert({
    id,
    once,
    secret,
    kind,
    issuer_id: issuerId,
    prefix,
    count,
    number,
    source,
    source_id: sourceId,
    issued_at: kept.issuedAt,
    issued_on: issuedOn,
    keep_until: kept.keepUntil,
    issuer_name: seller.legalName,
    buyer_name: buyer.name,
    currency,
    net,
    gross,
    content: write(kept),
    ...more,
  })}`;
  for (const line of lines)
    yield* sql`INSERT INTO invoices_lines ${sql.insert({
      document_id: id,
      source: line.source,
      quantity: line.quantity,
      net: line.net,
      gross: line.gross,
    })}`;
});
