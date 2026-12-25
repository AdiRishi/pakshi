import { decode, filesIn, findFiles } from "@repo/fields";
import { Call, Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { accountFields } from "../fields/kinds.ts";
import { AccountRow, noAccount } from "./rows.ts";

const pageSize = 50;
const mostWords = 8;

/** Where the next page starts: the last account of this one. */
const Cursor = Schema.fromJsonString(Schema.Tuple([Schema.Int, Schema.String]));
const readCursor = Schema.decodeUnknownOption(Cursor);
const writeCursor = Schema.encodeSync(Cursor);

const Person = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  created_at: Schema.Int,
});

/** The people with an account, whoever came last first. Every word is in their name or address. */
export const listAccounts = Effect.fn("accounts.list")(function* (input: {
  readonly search: string | null;
  readonly cursor: string | null;
}) {
  const { sql } = yield* Database;
  const words = (input.search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const [before, last] = Option.getOrElse(readCursor(input.cursor), () => [null, ""] as const);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Person,
    execute: () => sql`SELECT id, email, name, created_at FROM accounts
      WHERE ${sql.and([
        sql`(${before} IS NULL OR (created_at, id) < (${before}, ${last}))`,
        ...words.map(
          (word) => sql`instr(lower(concat_ws(char(10), name, email)), lower(${word})) > 0`,
        ),
      ])}
      ORDER BY created_at DESC, id DESC LIMIT ${pageSize + 1}`,
  });
  const rows = yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
  const page = rows.slice(0, pageSize);
  const end = rows.length > pageSize ? page.at(-1) : undefined;
  return {
    items: page.map(({ created_at, ...person }) => ({ ...person, createdAt: created_at })),
    nextCursor: end ? writeCursor([end.created_at, end.id]) : null,
  };
});

/** One account with everything in it, also what the site keeps private. */
export const openAccount = Effect.fn("accounts.open")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  const fields = accountFields((yield* Call).release.definition);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ ...AccountRow.fields, created_at: Schema.Int }),
    execute: () => sql`SELECT id, email, name, fields, created_at FROM accounts WHERE id = ${id}`,
  });
  const [row] = yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
  if (!row) return yield* noAccount(id);
  const fileOf = yield* findFiles(filesIn(fields, row.fields, true));
  return {
    id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
    values: decode(fields, row.fields, { withPrivate: true, whole: true, fileOf }, true),
  };
});
