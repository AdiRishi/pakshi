import { type Permission, permissionOn, type Where } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { decode, filesIn, findFiles, holdsMoney } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkPage,
  checkRows,
  type Chosen,
  Database,
  type HowMuch,
  type Order,
  readPage,
  Refusal,
  seesAmounts,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { accounts } from "../contract/index.ts";
import { accountFields, type AccountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { phoneKeys } from "./called.ts";
import { changedAt, comparable, createdAt, filterAccounts } from "./filter.ts";
import { findSameMailbox } from "./mailbox.ts";
import { isAccount } from "./may-sign-in.ts";
import {
  AccountRow,
  describeRows,
  findPerson,
  hasSignedIn,
  noAccount,
  personColumns,
  PersonRow,
} from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

const mostWords = 8;
const checkPeople = checkRows(PersonRow);
const readAccounts = Schema.decodeUnknownEffect(Schema.Array(Schema.toType(AccountRow)));

type OrderBy = NonNullable<Input<"list">["orderBy"]>;

/** From À to ÿ. SQLite would put a name that begins with one of them behind Z. */
const plainLetters = "aaaaaaaceeeeiiiidnooooo×ouuuuyþsaaaaaaaceeeeiiiidnooooo÷ouuuuyþy";
/** Somebody without a name stands where Studio calls them by something else. */
const called = "coalesce(name, email, phone, '')";
const sortedAs = `iif(unicode(${called}) BETWEEN 192 AND 255,
  substr('${plainLetters}', unicode(${called}) - 191, 1) || lower(substr(${called}, 2)),
  lower(${called}))`;

const orders = new Map<string, Pick<Order, "value" | "is">>([
  ["name", { value: sortedAs, is: "text" }],
  ["createdAt", { value: "created_at", is: "text" }],
]);

/** Whoever came last is first, unless somebody asks for another order. */
const rowsOf = Effect.fnUntraced(function* (wanted: Statement<object>, orderBy: OrderBy = []) {
  const [text, values] = wanted.compile();
  const order: Order[] = [];
  for (const [name, direction] of orderBy.length ? orderBy : ([["createdAt", "desc"]] as const)) {
    const by = orders.get(name);
    if (!by)
      return yield* new Refusal({
        code: "invalid",
        message: `People can't be sorted by ${name}. Use name or createdAt.`,
        fields: [name],
      });
    order.push({ ...by, direction });
  }
  const direction = order.at(-1)?.direction ?? "desc";
  return {
    from: "accounts",
    where: { text, values },
    order: [...order, { value: "id", is: "text", direction }],
  } satisfies Partial<Chosen>;
});

/** One page of people. `list` is what somebody asked, so that a cursor can't go on with another. */
const readPeople = Effect.fnUntraced(function* (
  wanted: Statement<object>,
  list: readonly Json[],
  howMuch: HowMuch,
  orderBy?: OrderBy,
) {
  const page = yield* readPage({
    ...(yield* rowsOf(wanted, orderBy)),
    ...howMuch,
    columns: personColumns,
    list: ["accounts", ...list],
  });
  return { ...page, rows: yield* checkPeople(page.rows) };
});

/** What `site.system.accounts.list` asks for. */
export const pageOfAccounts = Effect.fn("accounts.page")(function* ({
  where,
  ...page
}: Input<"page">) {
  const { sql } = yield* Database;
  const wanted = sql`${yield* isAccount} AND (${yield* filterAccounts(where, "site")})`;
  const howMuch = yield* checkPage(page);
  const { rows, nextCursor, total } = yield* readPeople(wanted, [where], howMuch);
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
    ...words.map((word) => {
      const small = word.toLocaleLowerCase();
      // SQLite only knows the small letters from a to z, so an "É" stays as it is.
      const written = [small, small.charAt(0).toLocaleUpperCase() + small.slice(1)];
      return sql.or(
        written.map(
          (one) => sql`instr(lower(concat_ws(char(10), name, email)), lower(${one})) > 0`,
        ),
      );
    }),
  ]);
  return sql`unfinished_since IS NULL AND (${hasWords} OR ${hasPhone})`;
});

type Wanted = Pick<Input<"list">, "search" | "where" | "orderBy">;

/** Whoever may not see amounts could still find one by asking who has more than another. */
const checkAmounts = Effect.fnUntraced(function* (where: Where) {
  const call = yield* Call;
  const fields = accountFields(call.release.definition);
  const amount = Object.keys(where).find((name) => fields[name] && holdsMoney(fields[name]));
  if (amount !== undefined && !seesAmounts(call))
    return yield* staffRefusal("not_allowed", forStaff.said("person.noAmounts"), {
      fields: [amount],
    });
});

const wantedByStaff = Effect.fnUntraced(function* ({ search, where = {} }: Wanted) {
  const { sql } = yield* Database;
  yield* checkAmounts(where);
  return sql`${yield* matching(search)} AND (${yield* filterAccounts(where, "staff")})`;
});

/** Everybody, for Studio. */
export const listAccounts = Effect.fn("accounts.list")(function* (asked: Input<"list">) {
  const { search, where = {}, orderBy, cursor, total: withTotal } = asked;
  const { rows, nextCursor, total, seen } = yield* readPeople(
    yield* wantedByStaff(asked),
    [search, where],
    { limit: yield* checkLimit(asked.limit), cursor, total: withTotal },
    orderBy,
  );
  const fields = accountFields((yield* Call).release.definition);
  return { items: rows.map((row) => showListed(fields, row)), nextCursor, total, seen };
});

const showListed = (
  all: AccountFields,
  { id, email, name, phone, language, fields, may_sign_in, blocked_at, created_at }: PersonRow,
) => ({
  id,
  email,
  name,
  phone,
  language,
  hasAccount: may_sign_in,
  blockedAt: blocked_at,
  createdAt: Date.parse(created_at),
  // None of these holds a file.
  values: decode(comparable(all), fields, {
    withPrivate: true,
    whole: false,
    fileOf: () => undefined,
  }),
});

/**
 * What somebody has to be allowed to read to know a filter: what it points at, or an amount. Whoever
 * may only see people gets no saved list that names one of these.
 */
const namedIn = Effect.fnUntraced(function* (where: Where) {
  const fields = accountFields((yield* Call).release.definition);
  return Object.keys(where).flatMap((name): readonly Permission[] => {
    const field = fields[name];
    if (field?.kind === "reference") return [permissionOn(field.to, "read")];
    return field && holdsMoney(field) ? ["payments.read"] : [];
  });
});

/** All of them, for whoever chooses many. */
export const chooseAccounts = Effect.fnUntraced(function* (asked: Wanted) {
  return {
    ...(yield* rowsOf(yield* wantedByStaff(asked), asked.orderBy)),
    id: "id",
    version: "version",
    addedAt: createdAt,
    changedAt,
    names: yield* namedIn(asked.where ?? {}),
  };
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
    ...showListed(fields, row),
    joinedAt: row.joined_at,
    invitedAt: row.invited_at,
    hasSignedIn: hasSignedIn(row),
    version: String(row.version),
    values: decode(fields, row.fields, { withPrivate: true, whole: true, fileOf }, true),
    sameMailbox: yield* findSameMailbox(row),
  };
});

export const openPerson = Effect.fn("accounts.open")(function* ({ id }: Input<"open">) {
  return yield* showPerson((yield* findPerson(id)) ?? (yield* noAccount(id)));
});
