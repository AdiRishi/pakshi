import { Database, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Kind } from "../contract/document.ts";

const Row = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  number: Schema.String,
  secret: Schema.String,
});

/** The page of a document, which works for whoever has the address. */
export const pagePath = (secret: string) => `/pakshi/invoices/${secret}` as const;

export const urlOf = Effect.fnUntraced(function* (secret: string) {
  const { address } = yield* Site;
  return new URL(pagePath(secret), address).href;
});

/** Documents by their names, the oldest first. */
export const findNamed = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT id, kind, number, secret FROM invoices_documents
      WHERE ${where} ORDER BY issued_at, rowid`,
  });
  return yield* Effect.forEach(yield* read(), ({ secret, ...row }) =>
    Effect.map(urlOf(secret), (url) => ({ ...row, url })),
  );
});
