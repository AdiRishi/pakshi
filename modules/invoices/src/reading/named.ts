import { Database, rowsOf, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Kind } from "../contract/document.ts";

const readRows = rowsOf(
  Schema.Struct({
    id: Schema.String,
    kind: Kind,
    number: Schema.String,
    secret: Schema.String,
  }),
);

/** The page of a document, which works for whoever has the address. */
export const pagePath = (secret: string) => `/pakshi/invoices/${secret}` as const;

export const urlOf = Effect.fnUntraced(function* (secret: string) {
  const { address } = yield* Site;
  return new URL(pagePath(secret), address).href;
});

export const findNamed = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  return yield* Effect.forEach(
    yield* readRows(sql`SELECT id, kind, number, secret FROM invoices_documents
      WHERE ${where} ORDER BY issued_at, rowid`),
    ({ secret, ...row }) => Effect.map(urlOf(secret), (url) => ({ ...row, url })),
  );
});
