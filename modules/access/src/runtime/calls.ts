import { Accounts, CurrentAccount } from "@repo/accounts";
import { Call, Database, Jobs, Refusal, type Events, type RuleBroken } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { AccessCalls, type Opens } from "../contract/index.ts";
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
  new Refusal({ code: "not_found", message: `There is no account ${id}.` });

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

const inModule = Effect.map(
  Effect.context<Services>(),
  (services) =>
    <Input, Output>(
      run: (
        input: Input,
      ) => Effect.Effect<
        Output,
        Refusal | RuleBroken | SqlError | Schema.SchemaError,
        Services | Call
      >,
    ) =>
    (input: Input) =>
      Effect.andThen(needsAccounts, run(input)).pipe(
        Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die, SchemaError: Effect.die }),
        Effect.provideContext(services),
      ),
);

/** Studio asks for `access.give` and `access.end` too, and gets the same handlers. */
export const accessCallsLayer = AccessCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "access.has": handle(has),
    "access.holders": handle(({ collection, cursor }) => listHolders(collection, cursor)),
    "access.give": handle(give),
    "access.end": handle(end),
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
