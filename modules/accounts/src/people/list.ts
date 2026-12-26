import { decode, filesIn, findFiles } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkPage,
  type Chosen,
  Database,
  type HowMuch,
  readPage,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { accounts } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { phoneKeys } from "./called.ts";
import { filterAccounts } from "./filter.ts";
import {
  AccountRow,
  describeRows,
  findPerson,
  hasSignedIn,
  noAccount,
  personColumns,
  PersonRow,
  versionOf,
} from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

const mostWords = 8;
const readRows = Schema.decodeUnknownEffect(Schema.Array(PersonRow));
const readAccounts = Schema.decodeUnknownEffect(Schema.Array(Schema.toType(AccountRow)));

interface Asked {
  readonly limit?: number | undefined;
  readonly cursor: string | null;
  readonly total?: boolean | undefined;
  readonly search: string | null;
}
/** Whoever came last is first. */
const rowsOf = (wanted: Statement<object>) => {
  const [text, values] = wanted.compile();
  return {
    from: "accounts",
    where: { text, values },
    order: [
      { value: "created_at", is: "text", direction: "desc" },
      { value: "id", is: "text", direction: "desc" },
    ],
  } satisfies Partial<Chosen>;
};

/** One page of people. */
const readPeople = Effect.fnUntraced(function* (
  wanted: Statement<object>,
  /** The words that made the condition, so that a cursor can't go on with others. */
  search: string | null,
  howMuch: HowMuch,
) {
  const rows = rowsOf(wanted);
  const page = yield* readPage({
    ...rows,
    ...howMuch,
    columns: personColumns,
    list: ["accounts", rows.where.text, search],
  });
  return { ...page, rows: yield* Effect.orDie(readRows(page.rows)) };
});

/** What `site.accounts.list` asks for. */
export const pageOfAccounts = Effect.fn("accounts.page")(function* ({
  where,
  ...page
}: Input<"page">) {
  const { sql } = yield* Database;
  const wanted = sql`may_sign_in = 1 AND (${yield* filterAccounts(where)})`;
  const { rows, nextCursor, total } = yield* readPeople(wanted, null, yield* checkPage(page));
  const items = yield* describeRows(yield* Effect.orDie(readAccounts(rows)));
  return { items, nextCursor, total };
});

/**
 * Every word is in their name or address. Digits also find them by a part of a phone number, however
 * somebody has written that.
 */
const matching = Effect.fnUntraced(function* (search: string | null) {
  const { sql } = yield* Database;
  const fields = accountFields((yield* Call).release.definition);
  const phones = phoneKeys(fields);
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const digits = (search ?? "").replaceAll(/[\s().+-]/gu, "");
  const hasPhone = /^\d{3,}$/u.test(digits)
    ? sql`(instr(${digitsOf(sql, "phone")}, ${digits}) > 0 OR EXISTS (
        SELECT 1 FROM json_each(fields) f
        WHERE f.key IN (SELECT value FROM json_each(${JSON.stringify(phones)}))
          AND instr(${digitsOf(sql, "f.value")}, ${digits}) > 0))`
    : sql`0`;
  const hasWords = sql.and([
    sql`1`,
    ...words.map((word) => sql`instr(lower(concat_ws(char(10), name, email)), lower(${word})) > 0`),
  ]);
  return sql`unfinished_since IS NULL AND (${hasWords} OR ${hasPhone})`;
});

/** Everybody, for Studio. */
export const listAccounts = Effect.fn("accounts.list")(function* ({
  search,
  limit,
  cursor,
  total: withTotal,
}: Asked) {
  const { rows, nextCursor, total, seen } = yield* readPeople(yield* matching(search), search, {
    limit: yield* checkLimit(limit),
    cursor,
    total: withTotal,
  });
  return {
    items: rows.map(showListed),
    nextCursor,
    total,
    seen,
  };
});

const showListed = ({ id, email, name, phone, language, may_sign_in, created_at }: PersonRow) => ({
  id,
  email,
  name,
  phone,
  language,
  hasAccount: may_sign_in,
  createdAt: Date.parse(created_at),
});

/** Better Auth keeps it as a text, which SQLite takes for larger than any number. */
const createdAt = "CAST(round(unixepoch(created_at, 'subsec') * 1000) AS INTEGER)";

/** All of them, for whoever chooses many. */
export const chooseAccounts = Effect.fnUntraced(function* ({
  search,
}: {
  readonly search: string | null;
}) {
  return { ...rowsOf(yield* matching(search)), id: "id", addedAt: createdAt, names: [] };
});

/** SQL for a phone number without what people write between the digits. */
const digitsOf = (sql: Database["Service"]["sql"], value: string) =>
  sql.literal(
    [" ", "-", "(", ")", ".", "+"].reduce((text, one) => `replace(${text}, '${one}', '')`, value),
  );

/** One person with everything that the site keeps about them, also what is private. */
export const showPerson = Effect.fnUntraced(function* (row: PersonRow) {
  const fields = accountFields((yield* Call).release.definition);
  const fileOf = yield* findFiles(filesIn(fields, row.fields, true));
  return {
    ...showListed(row),
    joinedAt: row.joined_at,
    hasSignedIn: hasSignedIn(row),
    version: yield* versionOf(row),
    values: decode(fields, row.fields, { withPrivate: true, whole: true, fileOf }, true),
  };
});

export const openPerson = Effect.fn("accounts.open")(function* ({ id }: Input<"open">) {
  return yield* showPerson((yield* findPerson(id)) ?? (yield* noAccount(id)));
});
