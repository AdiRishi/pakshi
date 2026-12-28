import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Issuer } from "../contract/issuer.ts";

const IssuerText = Schema.fromJsonString(Issuer);
const encode = Schema.encodeSync(IssuerText);
const read = rowsOf(
  Schema.Struct({
    revision: Schema.String,
    since: Schema.Int,
    until: Schema.NullOr(Schema.Int),
    issuer: IssuerText,
  }),
);

const versions = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* read(
    sql`SELECT revision, since, until, issuer FROM invoices_issuers WHERE ${where}`,
  );
  return rows.map(({ issuer, ...version }) => ({ ...issuer, ...version }));
});

export const readIssuers = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* versions(
    sql`until IS NULL ORDER BY issuer ->> 'isMain' DESC, issuer ->> 'legalName', id`,
  );
});

export const readFormerIssuers = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* versions(
    sql`until IS NOT NULL AND rowid IN (SELECT max(rowid) FROM invoices_issuers GROUP BY id)`,
  );
});

export const issuerHistory = Effect.fnUntraced(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  return yield* versions(sql`id = ${id} ORDER BY rowid`);
});

export const issuerAt = Effect.fnUntraced(function* (id: string | null, time: number) {
  const { sql } = yield* Database;
  const who = id === null ? sql`issuer ->> 'isMain' = 1` : sql`id = ${id}`;
  const [issuer] = yield* versions(
    sql`${who} AND since <= ${time} AND (until IS NULL OR until > ${time})`,
  );
  return issuer;
});

export const closeIssuer = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  yield* sql`UPDATE invoices_issuers SET until = ${yield* Clock.currentTimeMillis} WHERE id = ${id} AND until IS NULL`;
});

export const writeIssuer = Effect.fnUntraced(function* (issuer: Issuer) {
  const { sql } = yield* Database;
  yield* closeIssuer(issuer.id);
  const revision = crypto.randomUUID();
  yield* sql`INSERT INTO invoices_issuers (id, revision, since, issuer)
    VALUES (${issuer.id}, ${revision}, ${yield* Clock.currentTimeMillis}, ${encode(issuer)})`;
  return revision;
});
