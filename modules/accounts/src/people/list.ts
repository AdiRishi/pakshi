import type { Where } from "@repo/definition";
import { decode, filesIn, findFiles } from "@repo/fields";
import { Call, checkLimit, type Chosen, Database, readPage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { phoneIn, phoneKeys } from "./called.ts";
import { filterAccounts } from "./filter.ts";
import { AccountRow, describeRows, noAccount, versionOf } from "./rows.ts";

const mostWords = 8;
const ListedRow = Schema.Struct({ ...AccountRow.fields, created_at: Schema.Int });
const readRows = Schema.decodeUnknownEffect(Schema.Array(ListedRow));

interface Asked {
  readonly limit?: number | undefined;
  readonly cursor: string | null;
  readonly total?: boolean | undefined;
  /** The words that made the condition, so that a cursor can't go on with others. */
  readonly search?: string | null;
}
/** Whoever came last is first. */
const rowsOf = (wanted: Statement<object>) => {
  const [text, values] = wanted.compile();
  return {
    from: "accounts",
    where: { text, values },
    order: [
      { value: "created_at", is: "number", direction: "desc" },
      { value: "id", is: "text", direction: "desc" },
    ],
  } satisfies Partial<Chosen>;
};

/** One page of accounts. */
const readAccounts = Effect.fnUntraced(function* (
  wanted: Statement<object>,
  { search = null, ...asked }: Asked,
) {
  const rows = rowsOf(wanted);
  const page = yield* readPage({
    ...rows,
    columns: "id, email, name, fields, created_at",
    limit: yield* checkLimit(asked.limit),
    cursor: asked.cursor,
    total: asked.total,
    list: ["accounts", rows.where.text, search],
  });
  return { ...page, rows: yield* Effect.orDie(readRows(page.rows)) };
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
  const { rows, nextCursor } = yield* readAccounts(yield* filterAccounts(where), page);
  return { items: yield* describeRows(rows), nextCursor };
});

/**
 * Every word is in their name or address. Digits also find them by a phone number, however somebody
 * has written that.
 */
const matching = Effect.fnUntraced(function* (search: string | null) {
  const { sql } = yield* Database;
  const fields = accountFields((yield* Call).release.definition);
  const phones = phoneKeys(fields);
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const digits = (search ?? "").replaceAll(/[\s().+-]/gu, "");
  const hasPhone =
    phones.length && /^\d{3,}$/u.test(digits)
      ? sql`EXISTS (SELECT 1 FROM json_each(fields) f
          WHERE f.key IN (SELECT value FROM json_each(${JSON.stringify(phones)}))
            AND instr(${digitsOf(sql, "f.value")}, ${digits}) > 0)`
      : sql`0`;
  const hasWords = sql.and([
    sql`1`,
    ...words.map((word) => sql`instr(lower(concat_ws(char(10), name, email)), lower(${word})) > 0`),
  ]);
  return sql`(${hasWords} OR ${hasPhone})`;
});

/** The people with an account, for Studio. */
export const listAccounts = Effect.fn("accounts.list")(function* (
  asked: Asked & { readonly search: string | null },
) {
  const { rows, nextCursor, total, readAt } = yield* readAccounts(
    yield* matching(asked.search),
    asked,
  );
  const fields = accountFields((yield* Call).release.definition);
  return {
    items: rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      phone: phoneIn(fields, row.fields),
      createdAt: row.created_at,
    })),
    nextCursor,
    total,
    readAt,
  };
});

/** All of them, for whoever chooses many. */
export const chooseAccounts = Effect.fnUntraced(function* ({
  search,
}: {
  readonly search: string | null;
}) {
  return { ...rowsOf(yield* matching(search)), id: "id", addedAt: "created_at", names: [] };
});

/** SQL for a phone number without what people write between the digits. */
const digitsOf = (sql: Database["Service"]["sql"], value: string) =>
  sql.literal(
    [" ", "-", "(", ")", ".", "+"].reduce((text, one) => `replace(${text}, '${one}', '')`, value),
  );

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
    phone: phoneIn(fields, row.fields),
    createdAt: row.created_at,
    version: yield* versionOf(row),
    values: decode(fields, row.fields, { withPrivate: true, whole: true, fileOf }, true),
  };
});
