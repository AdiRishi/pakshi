import { foldText, type Permission, permissionOn, type Where } from "@repo/definition";
import { epochMillis } from "@repo/definition/time";
import type { Json } from "@repo/definition/wire";
import {
  foldedIn,
  searchPhrase,
  decode,
  filesIn,
  findFiles,
  holdsMoney,
  phoneNumber,
} from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkPage,
  checkRows,
  type Chosen,
  Database,
  isOneOf,
  type HowMuch,
  mayDo,
  type Order,
  readPage,
  Refusal,
  seesAmounts,
  staffRefusal,
  tell,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { accounts } from "../contract/index.ts";
import { accountFields, type AccountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { phoneKeys } from "./called.ts";
import { changedAt, comparable, createdAt, filterAccounts } from "./filter.ts";
import { groupsOfPeople } from "./groups.ts";
import { findSameMailbox } from "./mailbox.ts";
import { isAccount } from "./may-sign-in.ts";
import { accountLinks, checkNamedLinks } from "./references.ts";
import {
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

type OrderBy = NonNullable<Input<"list">["orderBy"]>;

/** From À to ÿ. SQLite would put a name that begins with one of them behind Z. */
const plainLetters = "aaaaaaaceeeeiiiidnooooo×ouuuuyþsaaaaaaaceeeeiiiidnooooo÷ouuuuyþy";
/** Somebody without a name stands where Studio calls them by something else. */
const called = "coalesce(name, email, phone, user_id, '')";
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
  const items = yield* describeRows(rows);
  return { items, nextCursor, total };
});

/**
 * Every word is in their name, address or app user ID. Digits also find them by part of a phone
 * number, however somebody has written it.
 */
const matching = Effect.fnUntraced(function* (search: string | null) {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const fields = accountFields(definition);
  const phones = phoneKeys(fields);
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const digits = (search ?? "").replaceAll(/[\s().+-]/gu, "");
  const full = phoneNumber(search ?? "", definition.languages[0]);
  const inNumber = (column: string) => {
    const value = digitsOf(sql, column);
    return full.startsWith("+") && full.slice(1) !== digits
      ? sql`(instr(${value}, ${digits}) > 0 OR ${value} = ${full.slice(1)})`
      : sql`instr(${value}, ${digits}) > 0`;
  };
  const hasWords = sql.and([
    sql`1`,
    ...words.map(foldText).map((word) => {
      const phrase = searchPhrase(word);
      const matches = sql`instr(concat_ws(char(10), folded ->> 'name', folded ->> 'email', folded ->> 'user_id'), ${word}) > 0`;
      return phrase
        ? sql`rowid IN (SELECT rowid FROM ${sql(foldedIn("accounts"))} WHERE folded MATCH ${phrase}) AND ${matches}`
        : matches;
    }),
  ]);
  if (!/^\d{3,}$/u.test(digits)) return sql`unfinished_since IS NULL AND ${hasWords}`;
  const hasPhone = sql`(${inNumber("phone")} OR EXISTS (
        SELECT 1 FROM json_each(fields) f
        WHERE ${isOneOf(sql, "f.key", phones)}
          AND ${inNumber("f.value")}))`;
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

const readGroups = Schema.decodeUnknownOption(
  Schema.Union([Schema.String, Schema.Struct({ in: Schema.Array(Schema.String) })]),
);
/** One group, or any of several. */
const inGroups = Effect.fnUntraced(function* (asked: Where[string]) {
  const { sql } = yield* Database;
  const groups = Option.getOrUndefined(readGroups(asked));
  if (groups === undefined)
    return yield* new Refusal({
      code: "invalid",
      message:
        'Filter people by "in.group" with the ID of a group, or with { in: [...] } for several.',
    });
  const ids = Predicate.isString(groups) ? [groups] : groups.in;
  return sql`accounts.id IN (SELECT account_id FROM accounts_in_groups
    WHERE ${isOneOf(sql, "group_id", ids)})`;
});

/** Takes out of `where` what no field of a person says: a group, and what another module knows. */
const splitSets = Effect.fnUntraced(function* (where: Where) {
  const { sql } = yield* Database;
  const { "in.group": group, ...others } = where;
  const known = (yield* tell(accounts, "sets", {})).flat();
  const sets = known.filter(({ name }) => others[`in.${name}`] === true);
  return {
    sets,
    fields: Object.fromEntries(
      Object.entries(others).filter(([name]) => !sets.some((set) => `in.${set.name}` === name)),
    ),
    isInAll: sql.and([
      sql`1`,
      ...(group === undefined ? [] : [yield* inGroups(group)]),
      ...sets.map(({ isIn }) => sql.literal(isIn)),
    ]),
  };
});

const wantedByStaff = Effect.fnUntraced(function* ({ search, where = {} }: Wanted) {
  const { sql } = yield* Database;
  const { sets, fields, isInAll } = yield* splitSets(where);
  const { staff } = yield* Call;
  // Whoever doesn't see the orders could else find out who has one.
  if (sets.some(({ needs }) => !mayDo(staff, needs)))
    return yield* staffRefusal("not_allowed", forStaff.said("person.noSet"));
  yield* checkAmounts(fields);
  return sql`${yield* matching(search)} AND ${isInAll}
    AND (${yield* filterAccounts(fields, "staff")})`;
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
  const groupsOf = yield* groupsOfPeople(rows.map(({ id }) => id));
  const canReference = yield* accountLinks(
    fields,
    rows.map((row) => row.fields),
  );
  const items = rows.map((row) => ({
    ...showListed(fields, row, canReference),
    groups: groupsOf(row.id),
  }));
  return { items, nextCursor, total, seen };
});

const showListed = (
  all: AccountFields,
  {
    id,
    user_id,
    email,
    name,
    phone,
    language,
    fields,
    may_sign_in,
    blocked_at,
    created_at,
  }: PersonRow,
  canReference: Effect.Success<ReturnType<typeof accountLinks>>,
) => ({
  id,
  ...(user_id !== null && { userId: user_id }),
  email,
  name,
  phone,
  language,
  hasAccount: may_sign_in,
  blockedAt: blocked_at,
  createdAt: epochMillis(created_at),
  // None of these holds a file.
  values: decode(comparable(all), fields, {
    withPrivate: true,
    whole: false,
    fileOf: () => undefined,
    canReference,
  }),
});

/**
 * What somebody has to be allowed to read to know a filter: what it points at, or an amount. Whoever
 * may only see people gets no saved list that names one of these.
 */
const namedIn = Effect.fnUntraced(function* (where: Where) {
  const { definition } = (yield* Call).release;
  const own = accountFields(definition);
  const { sets, fields } = yield* splitSets(where);
  yield* checkNamedLinks(own, fields);
  return [
    ...sets.map(({ needs }) => needs),
    ...Object.keys(fields).flatMap((name): readonly Permission[] => {
      const field = own[name];
      if (field?.kind === "reference" && !definition.collections[field.to]?.staffScope)
        return [permissionOn(field.to, "read")];
      return field && holdsMoney(field) ? ["payments.read"] : [];
    }),
  ];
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
  const canReference = yield* accountLinks(fields, [row.fields]);
  const fileOf = yield* findFiles(filesIn(fields, row.fields, true));
  return {
    ...showListed(fields, row, canReference),
    groups: (yield* groupsOfPeople([row.id]))(row.id),
    joinedAt: row.joined_at,
    invitedAt: row.invited_at,
    hasSignedIn: hasSignedIn(row),
    version: String(row.version),
    values: decode(
      fields,
      row.fields,
      { withPrivate: true, whole: true, fileOf, canReference },
      true,
    ),
    sameMailbox: yield* findSameMailbox(row),
  };
});

export const openPerson = Effect.fn("accounts.open")(function* ({ id }: Input<"open">) {
  return yield* showPerson((yield* findPerson(id)) ?? (yield* noAccount(id)));
});
