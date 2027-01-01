import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { EditTerms, Proposal, StaffProposal } from "../contract/edits.ts";

const terms = Schema.fromJsonString(EditTerms);
export const writeEditTerms = Schema.encodeSync(terms);
export const forBuyer = Schema.encodeSync(Proposal);
const read = rowsOf(
  Schema.Struct({
    terms,
    proposal: Schema.String,
    until: Schema.Int,
    status: Proposal.fields.status,
    at: Schema.Int,
    by: StaffProposal.fields.by,
    decidedAt: StaffProposal.fields.decidedAt,
    decidedBy: StaffProposal.fields.decidedBy,
    buyer: Schema.BooleanFromBit,
    reviewed: Schema.String,
  }),
);

export const proposals = Effect.fnUntraced(function* (id: string, latest = false) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const rows =
    yield* read(sql`SELECT id AS proposal,terms,until,at,by,buyer,reviewed,decided_by AS decidedBy,
    CASE WHEN status='pending' AND until<=${now} THEN 'expired' ELSE status END AS status,
    CASE WHEN status='pending' AND until<=${now} THEN until ELSE decided_at END AS decidedAt
    FROM shop_order_edits WHERE order_id=${id} ORDER BY at DESC,rowid DESC LIMIT ${latest ? 1 : -1}`);
  return rows.map(({ terms, ...entry }) => ({ ...terms, ...entry }));
});

export const latestProposal = Effect.fnUntraced(function* (id: string) {
  const [proposal] = yield* proposals(id, true);
  return proposal ? forBuyer(proposal) : null;
});
