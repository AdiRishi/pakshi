import { Accounts } from "@repo/accounts";
import { labelOf, permissionToSee } from "@repo/definition";
import { Call, Database, Jobs, rowsOf, readCopyRows } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Access, type Period, type Reason } from "./access.ts";
import { compareLater } from "./members.ts";
import { itemsOf, type Item } from "./opens.ts";
import { everyGrant } from "./shared.ts";
import { openAt } from "./union.ts";

const readItems = rowsOf(Schema.Struct({ collection: Schema.String, entry: Schema.String }));

/** Every kind of reason that a grant can have. */
type Source =
  | Reason
  | {
      readonly accountId: string;
      readonly kind: "gift";
      readonly id: "site" | "staff";
    };

const closing = ({ until, closesAt, closesAs = "expired" }: Period) => ({
  until: until?.getTime() ?? null,
  closesAt: until === null ? null : Math.max(until.getTime(), closesAt?.getTime() ?? 0),
  because: closesAs,
});

/** The change, and the job that tells the site if it matters. */
export const withNews = Effect.fnUntraced(function* (accountId: string, change: Statement<object>) {
  return [change, yield* compareLater(accountId)];
});

/** A gift can be renewed. Replaying a payment must never reopen an ended grant. */
export const insertGrants = Effect.fnUntraced(function* (
  { accountId, kind, id }: Source,
  items: readonly Item[],
  period: Period,
  now: number,
) {
  const { sql } = yield* Database;
  const accounts = yield* Accounts;
  const { until, closesAt, because } = closing(period);
  return sql`INSERT INTO access_grants
      (account_id, collection, entry, kind, source, since, until, closes_at, closes_because)
    SELECT ${accountId}, value ->> 'collection', value ->> 'entry', ${kind}, ${id}, ${now},
      ${until}, ${closesAt}, ${because}
    FROM json_each(${JSON.stringify(items)}) WHERE EXISTS (${accounts.exists(accountId)})
    ON CONFLICT ${
      kind !== "gift"
        ? sql`DO NOTHING`
        : sql`DO UPDATE SET until = excluded.until, closes_at = excluded.closes_at,
            closes_because = excluded.closes_because, ended = 0,
            since = CASE WHEN closes_at > ${now} OR closes_at IS NULL
              THEN since ELSE excluded.since END`
    }`;
});

/** The site hears nothing, because `account.deleted` says it all. */
export const forgetGrants = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const { sql, batch } = yield* Database;
  yield* batch([
    sql`DELETE FROM access_grants WHERE account_id = ${account}`,
    sql`DELETE FROM access_told WHERE account_id = ${account}`,
    sql`DELETE FROM access_members WHERE account_id = ${account}`,
  ]);
});

export const copyGrants = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql } = yield* Database;
  const access =
    yield* readCopyRows(sql`SELECT collection, entry, kind, since, until, closes_at, ended
    FROM access_grants WHERE account_id = ${account}`);
  return { data: { access } };
});

const readOpen = rowsOf(Schema.Struct({ collection: Schema.String }));

/** The collections in which somebody may open something now. */
export const whatIsOpen = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const now = yield* Clock.currentTimeMillis;
  const open = yield* readOpen(sql`SELECT DISTINCT collection FROM ${yield* everyGrant}
    WHERE account_id = ${account} AND ${openAt(sql, now)}`);
  return open.map(({ collection }) => ({
    needs: permissionToSee(definition, collection),
    label: labelOf(collection, definition.collections[collection] ?? {}),
  }));
});

export const accessServiceLayer = Layer.effect(
  Access,
  Effect.gen(function* () {
    const services = yield* Effect.context<Database | Jobs | Accounts>();
    const { sql } = yield* Database;
    const of = ({ accountId, kind, id }: Reason) =>
      sql`account_id = ${accountId} AND kind = ${kind} AND source = ${id} AND ended = 0`;
    return Access.of({
      give: Effect.fnUntraced(function* (reason, opens, period) {
        const items = yield* itemsOf(opens);
        const change = yield* insertGrants(reason, items, period, yield* Clock.currentTimeMillis);
        return yield* withNews(reason.accountId, change);
      }, Effect.provideContext(services)),
      change: Effect.fnUntraced(function* (reason, period) {
        const { until, closesAt, because } = closing(period);
        return yield* withNews(
          reason.accountId,
          sql`UPDATE access_grants SET until = ${until}, closes_at = ${closesAt},
            closes_because = ${because} WHERE ${of(reason)}`,
        );
      }, Effect.provideContext(services)),
      end: Effect.fnUntraced(function* (reason, because) {
        const now = yield* Clock.currentTimeMillis;
        const open = openAt(sql, now);
        return yield* withNews(
          reason.accountId,
          sql`UPDATE access_grants SET ended = 1,
            closes_at = CASE WHEN ${open} THEN ${now} ELSE closes_at END,
            closes_because = CASE WHEN ${open} THEN ${because} ELSE closes_because END
            WHERE ${of(reason)}`,
        );
      }, Effect.provideContext(services)),
      forGood: (accountId) =>
        Effect.map(
          readItems(sql`SELECT DISTINCT collection, entry FROM access_grants
            WHERE account_id = ${accountId} AND closes_at IS NULL AND ended = 0`),
          (items) =>
            Object.fromEntries(
              [...Map.groupBy(items, ({ collection }) => collection)].map(
                ([collection, entries]) => [collection, entries.map(({ entry }) => entry)],
              ),
            ),
        ),
    });
  }),
);

export const claimGrants = Effect.fnUntraced(function* ({
  account,
  person,
}: {
  readonly account: string;
  readonly person: string | null;
}) {
  if (!person) return;
  const { sql } = yield* Database;
  yield* sql`UPDATE OR IGNORE access_grants SET account_id = ${account} WHERE account_id = ${person}`;
  yield* forgetGrants({ account: person });
  yield* yield* compareLater(account);
});
