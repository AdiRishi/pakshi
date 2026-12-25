import { Accounts, CurrentAccount } from "@repo/accounts";
import { call, calls } from "@repo/module/contract";
import { Call, Database, inModule, Jobs, Refusal, type Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { AccessCalls, AccessStaffCalls, type Opens } from "./contract/index.ts";
import { insertGrants, withNews } from "./grants.ts";
import { listHolders } from "./holders.ts";
import { all, itemsOf } from "./opens.ts";
import { compare, compareExpired, compareJob, openAt } from "./union.ts";

export const expiredJob = call("access.compare_expired", { input: {}, output: Schema.Void });
export const AccessJobs = calls(compareJob, expiredJob);

interface Asked {
  readonly collection: string;
  readonly id: string;
  readonly accountId: string | null;
}

/** One query, also for the visitor, because the site asks on most pages. */
const has = Effect.fnUntraced(function* ({ collection, id, accountId }: Asked) {
  const { sql } = yield* Database;
  const account = accountId ?? sql`(${yield* (yield* CurrentAccount).query})`;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* sql`SELECT 1 FROM access_grants
    WHERE account_id = ${account} AND collection = ${collection} AND entry IN (${id}, ${all})
      AND ${openAt(sql, now)} LIMIT 1`;
  return found !== undefined;
});

const noAccount = (id: string) =>
  new Refusal({
    code: "not_found",
    message: `There is no account ${id}.`,
    words: { en: "This account isn't there any more.", fr: "Ce compte n'existe plus." },
  });

const checkAccount = Effect.fnUntraced(function* (id: string) {
  const [found] = yield* (yield* Accounts).exists(id);
  if (!found) return yield* noAccount(id);
});

const give = Effect.fnUntraced(function* (gift: {
  readonly accountId: string;
  readonly opens: Opens;
  readonly until: { readonly $date: string } | null;
}) {
  const { accountId, opens } = gift;
  const items = yield* itemsOf(opens);
  const until = gift.until && new Date(gift.until.$date);
  if (until && !(until.getTime() > (yield* Clock.currentTimeMillis)))
    return yield* new Refusal({
      code: "invalid",
      message: "until isn't a time that is still to come.",
      words: {
        en: "Choose a day that is still to come.",
        fr: "Choisissez un jour à venir.",
      },
      fields: ["until"],
    });
  yield* checkAccount(accountId);
  const { staff } = yield* Call;
  const source = { accountId, kind: "gift", id: staff ? "staff" : "site" } as const;
  const change = yield* insertGrants(source, items, { until }, "replace");
  yield* (yield* Database).batch(yield* withNews(accountId, change));
});

const end = Effect.fnUntraced(function* ({
  accountId,
  opens,
}: {
  readonly accountId: string;
  readonly opens: Opens;
}) {
  const items = yield* itemsOf(opens);
  yield* checkAccount(accountId);
  const { sql, batch } = yield* Database;
  const change = sql`UPDATE access_grants
    SET closes_at = ${yield* Clock.currentTimeMillis}, closes_because = 'removed', ended = 1
    WHERE account_id = ${accountId} AND kind = 'gift' AND ended = 0 AND EXISTS (
      SELECT 1 FROM json_each(${JSON.stringify(items)})
      WHERE value ->> 'collection' = collection AND value ->> 'entry' IN (entry, ${all}))`;
  yield* batch(yield* withNews(accountId, change));
});

type Services = Database | Jobs | Accounts | CurrentAccount;

const needsAccounts = Effect.gen(function* () {
  if ((yield* Call).release.definition.accounts) return;
  return yield* new Refusal({
    code: "invalid",
    message: "Nobody can have access on a site without accounts.",
    fix: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  });
});

const withAccounts =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(needsAccounts, run(input));

const Grant = Schema.Struct({
  collection: Schema.String,
  opens: Schema.String,
  because: Schema.Literals(["payment", "subscription", "gift"]),
  since: Schema.Int,
  until: Schema.NullOr(Schema.Int),
});

const list = Effect.fnUntraced(function* ({ accountId }: { readonly accountId: string }) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Grant,
    execute: () => sql`SELECT collection, entry AS opens, kind AS because, since, until
      FROM access_grants WHERE account_id = ${accountId} AND ${openAt(sql, now)}
      ORDER BY since DESC, collection, entry`,
  });
  return yield* read();
});

export const accessCallsLayer = AccessCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "access.has": handle(withAccounts(has)),
    "access.holders": handle(
      withAccounts(({ collection, cursor }) => listHolders(collection, cursor)),
    ),
    "access.give": handle(withAccounts(give)),
    "access.end": handle(withAccounts(end)),
  })),
);

export const accessStaffLayer = AccessStaffCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "access.list": handle(withAccounts(list)),
    "access.give": handle(withAccounts(give)),
    "access.end": handle(withAccounts(end)),
  })),
);

export const accessJobsLayer = AccessJobs.toLayer(
  Effect.map(Effect.context<Database | Jobs | Accounts | Events>(), (services) => ({
    "access.compare": ({ accountId }) =>
      compare(accountId).pipe(Effect.orDie, Effect.provideContext(services)),
    "access.compare_expired": () =>
      compareExpired.pipe(Effect.orDie, Effect.provideContext(services)),
  })),
);
