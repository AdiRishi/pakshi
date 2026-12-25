import type { Where } from "@repo/definition";
import { decode, filesIn, findFiles } from "@repo/fields";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Fragment } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { filterAccounts } from "./filter.ts";
import { AccountRow, describeRows, noAccount, versionOf } from "./rows.ts";

const pageSize = 50;
const mostWords = 8;

/** Where the next page starts: the last account of this one. */
const Cursor = Schema.fromJsonString(Schema.Tuple([Schema.Int, Schema.String]));
const readCursor = Schema.decodeEffect(Cursor);
const writeCursor = Schema.encodeSync(Cursor);

const ListedRow = Schema.Struct({ ...AccountRow.fields, created_at: Schema.Int });

/** One page of accounts, whoever came last first. */
const readPage = Effect.fnUntraced(function* (
  wanted: Fragment,
  { limit, cursor }: { readonly limit: number; readonly cursor: string | null },
) {
  const { sql } = yield* Database;
  const after = cursor === null ? null : yield* readCursor(cursor).pipe(Effect.mapError(notOurs));
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ListedRow,
    execute: () => sql`SELECT id, email, name, fields, created_at FROM accounts
      WHERE ${wanted}
        AND ${after ? sql`(created_at, id) < (${after[0]}, ${after[1]})` : sql`1`}
      ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`,
  });
  const found = yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
  const rows = found.slice(0, limit);
  const end = found.length > limit ? rows.at(-1) : undefined;
  return { rows, nextCursor: end ? writeCursor([end.created_at, end.id]) : null };
});

const notOurs = () =>
  new Refusal({
    code: "invalid",
    message: "This cursor is from no page of accounts.",
    fix: "Pass the nextCursor of the page before, or null for the first page.",
  });

/** What `site.accounts.list` asks for. */
export const pageOfAccounts = Effect.fn("accounts.page")(function* ({
  where,
  ...page
}: {
  readonly where: Where;
  readonly limit: number;
  readonly cursor: string | null;
}) {
  const { rows, nextCursor } = yield* readPage(yield* filterAccounts(where), page);
  return { items: yield* describeRows(rows), nextCursor };
});

/** The people with an account, for Studio. Every word is in their name or address. */
export const listAccounts = Effect.fn("accounts.list")(function* (input: {
  readonly search: string | null;
  readonly cursor: string | null;
}) {
  const { sql } = yield* Database;
  const words = (input.search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const wanted = sql.and([
    sql`1`,
    ...words.map((word) => sql`instr(lower(concat_ws(char(10), name, email)), lower(${word})) > 0`),
  ]);
  const { rows, nextCursor } = yield* readPage(wanted, { limit: pageSize, cursor: input.cursor });
  return {
    items: rows.map(({ id, email, name, created_at }) => ({
      id,
      email,
      name,
      createdAt: created_at,
    })),
    nextCursor,
  };
});

/** One account with everything in it, also what the site keeps private. */
export const openAccount = Effect.fn("accounts.open")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  const fields = accountFields((yield* Call).release.definition);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ListedRow,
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
    version: yield* versionOf(row),
    values: decode(fields, row.fields, { withPrivate: true, whole: true, fileOf }, true),
  };
});
