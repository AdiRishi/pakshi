import { accountGone, Accounts, CurrentAccount, visibleRecords } from "@repo/accounts";
import { labelOf, permissionToSee } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, mayDo, Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Fragment } from "effect/sql/Statement";

import { type access, Grant } from "./contract/index.ts";
import { insertGrants, withNews } from "./grants.ts";
import { all, type Item, itemsOf } from "./opens.ts";
import { everyGrant } from "./shared.ts";
import { forStaff } from "./texts/staff/index.ts";
import { checkTime } from "./time.ts";
import { openAt } from "./union.ts";

type Input<Name extends keyof (typeof access)["operations"]> = InputOf<typeof access, Name>;

const whose = Effect.fnUntraced(function* (accountId: string | undefined) {
  const { actor } = yield* Call;
  if (actor === "visitor" && accountId === undefined)
    return (yield* Database).sql`(${yield* (yield* CurrentAccount).query})`;
  if (actor !== "visitor" && accountId !== undefined) return accountId;
  return yield* new Refusal(
    actor === "visitor"
      ? {
          code: "invalid",
          message: "A visitor can only ask about themselves.",
          fix: "Ask about another account with site.system.access.has, as in { accountId }.",
        }
      : {
          code: "invalid",
          message: "There is no visitor here, so say whose access you mean.",
          fix: "Pass { accountId }.",
        },
  );
});

/** One query, also for the visitor, because the site asks on most pages. */
export const has = Effect.fnUntraced(function* ({ collection, id, accountId, to }: Input<"has">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const links = [{ collection, id }, ...(to ? [to] : [])];
  if (!links.every(yield* visibleRecords(links))) return false;
  if (to && (yield* Call).actor === "business") {
    const [held] = yield* sql`SELECT 1 FROM access_shared
      WHERE through = ${to.collection} AND holder = ${to.id} AND collection = ${collection}
        AND entry IN (${id}, ${all}) AND (until IS NULL OR until > ${now}) LIMIT 1`;
    return held !== undefined;
  }
  const account = yield* whose(accountId);
  const [found] = yield* sql`SELECT 1 FROM ${yield* everyGrant}
    WHERE account_id = ${account} AND collection = ${collection} AND entry IN (${id}, ${all})
      AND ${openAt(sql, now)} LIMIT 1`;
  return found !== undefined;
});

export const opened = Effect.fnUntraced(function* ({
  collection,
  ids,
  accountId,
}: Input<"opened">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* readIds(sql`SELECT value AS id FROM json_each(${JSON.stringify(ids)})
    WHERE EXISTS (SELECT 1 FROM ${yield* everyGrant}
      WHERE account_id = ${accountId} AND collection = ${collection} AND entry IN (value, ${all})
        AND ${openAt(sql, now)})`);
  return found.map(({ id }) => id);
});
const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

const checkAccount = Effect.fnUntraced(function* (id: string, seen: string | undefined) {
  const version = yield* (yield* Accounts).versionOf(id);
  if (version === null) return yield* accountGone(id);
  if (seen !== undefined && seen !== version)
    return yield* staffRefusal("condition", forStaff.said("accountChanged"));
});

/** Somebody could open it with an account of their own, so it takes what Studio asks of them. */
const checkSees = Effect.fnUntraced(function* (items: readonly Item[], action: "give" | "end") {
  const {
    staff,
    release: { definition },
  } = yield* Call;
  const visible = yield* visibleRecords(
    items.map(({ collection, entry }) => ({ collection, id: entry })),
    "grants",
  );
  const hidden = items.find(
    ({ collection, entry }) =>
      (action === "give" && staff && !mayDo(staff, permissionToSee(definition, collection))) ||
      !visible({ collection, id: entry }),
  );
  if (!hidden) return;
  const { collection } = hidden;
  const label = labelOf(collection, definition.collections[collection] ?? {});
  return yield* staffRefusal("not_allowed", forStaff.said("cantSee", { label }));
});

export const give = Effect.fnUntraced(function* (gift: Input<"give">) {
  const { accountId, version, opens } = gift;
  const items = yield* itemsOf(opens);
  const until = yield* checkTime(gift.until);
  yield* checkAccount(accountId, version);
  const { staff } = yield* Call;
  yield* checkSees(items, "give");
  const source = { accountId, kind: "gift", id: staff ? "staff" : "site" } as const;
  const change = yield* insertGrants(source, items, { until }, "replace");
  yield* Effect.all(yield* withNews(accountId, change));
});

const readKinds = rowsOf(Schema.Struct({ kind: Grant.fields.because }));

/** Says to staff why there is nothing to end, so that nobody believes that somebody lost it. */
const checkGiven = Effect.fnUntraced(function* (
  accountId: string,
  items: readonly Item[],
  isNamed: Fragment,
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [given] = yield* sql`SELECT 1 FROM access_grants
    WHERE account_id = ${accountId} AND kind = 'gift' AND ${isNamed} AND ${openAt(sql, now)} LIMIT 1`;
  if (given) return;
  const open = yield* readKinds(sql`SELECT kind FROM access_grants
    WHERE account_id = ${accountId} AND ${openAt(sql, now)} AND EXISTS (
      SELECT 1 FROM json_each(${JSON.stringify(items)}) WHERE value ->> 'collection' = collection
        AND (value ->> 'entry' = ${all} OR entry IN (value ->> 'entry', ${all})))`);
  const why = !open.length
    ? "neverGiven"
    : open.some(({ kind }) => kind === "gift")
      ? "hasEverything"
      : "paidFor";
  return yield* staffRefusal("condition", forStaff.said(why));
});

export const end = Effect.fnUntraced(function* ({ accountId, version, opens }: Input<"end">) {
  const items = yield* itemsOf(opens);
  yield* checkAccount(accountId, version);
  yield* checkSees(items, "end");
  const { sql } = yield* Database;
  const isNamed = sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(items)})
    WHERE value ->> 'collection' = collection AND value ->> 'entry' IN (entry, ${all}))`;
  if ((yield* Call).staff) yield* checkGiven(accountId, items, isNamed);
  const change = sql`UPDATE access_grants
    SET closes_at = ${yield* Clock.currentTimeMillis}, closes_because = 'removed', ended = 1
    WHERE account_id = ${accountId} AND kind = 'gift' AND ended = 0 AND ${isNamed}`;
  yield* Effect.all(yield* withNews(accountId, change));
});

const readList = rowsOf(
  Schema.Struct({
    ...Grant.fields,
    through: Schema.NullOr(Schema.String),
    holder: Schema.NullOr(Schema.String),
  }),
);

export const list = Effect.fnUntraced(function* ({ accountId }: Input<"list">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* readList(sql`SELECT collection, entry AS opens, kind AS because, since, until,
      through, holder
    FROM ${yield* everyGrant} WHERE account_id = ${accountId} AND ${openAt(sql, now)}
    ORDER BY since DESC, collection, entry`);
  const grant = yield* visibleRecords(
    rows.map(({ collection, opens }) => ({ collection, id: opens })),
    "grants",
  );
  const visible = yield* visibleRecords(
    rows.flatMap(({ through, holder }) =>
      through && holder ? [{ collection: through, id: holder }] : [],
    ),
  );
  return rows
    .filter(
      ({ collection, opens, through, holder }) =>
        grant({ collection, id: opens }) &&
        (!through || !holder || visible({ collection: through, id: holder })),
    )
    .map(({ through, holder, ...grant }) => ({
      ...grant,
      through: through === null || holder === null ? null : { collection: through, id: holder },
    }));
});
