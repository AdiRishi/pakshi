import { day } from "@repo/definition/time";
import { writeCookie } from "@repo/definition/wire";
import {
  type BusinessEvent,
  Call,
  Database,
  hash,
  log,
  Measurements,
  rowsOf,
  sign,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { confirmed, type Confirmed, eventId } from "./events.ts";
import { Traffic } from "./traffic.ts";

export const tables = [
  `CREATE TABLE visits_browsers (
    token TEXT PRIMARY KEY, site TEXT NOT NULL, anonymous TEXT NOT NULL UNIQUE,
    account TEXT, expires INTEGER NOT NULL) STRICT`,
  "CREATE INDEX visits_expiring ON visits_browsers (expires)",
  `CREATE TABLE visits_checkouts (
    purchase TEXT PRIMARY KEY, anonymous TEXT NOT NULL, account TEXT) STRICT`,
  "CREATE INDEX visits_by_browser ON visits_checkouts (anonymous)",
  `CREATE TABLE visits_pending (
    id TEXT NOT NULL, site TEXT NOT NULL, queued_at INTEGER NOT NULL,
    happened INTEGER NOT NULL, zone TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY (site, id)) STRICT`,
  "CREATE INDEX visits_waiting ON visits_pending (site, queued_at)",
] as const;

const consentLasts = 90 * day;
const keepPending = 30 * day;
const read = rowsOf(
  Schema.Struct({ anonymous: Schema.String, account: Schema.NullOr(Schema.String) }),
);
const signedIn = rowsOf(Schema.Struct({ id: Schema.NullOr(Schema.String) }));
const pending = rowsOf(
  Schema.Struct({
    id: Schema.String,
    happened: Schema.Int,
    zone: Schema.String,
    event: Schema.fromJsonString(confirmed),
  }),
);

export const choice = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const { browser, release, onlyReads } = yield* Call;
  const refused = HttpServerResponse.empty({ status: 403 });
  if (
    request.headers["sec-fetch-site"] !== "same-origin" ||
    !(Number(request.headers["content-length"]) <= 8) ||
    onlyReads ||
    browser?.preview
  )
    return refused;
  const answer = yield* request.text;
  const { site } = yield* Traffic;
  if (
    answer !== "withdraw" &&
    (answer !== "allow" || !site || release.definition.analytics?.identity !== "consent")
  )
    return refused;
  const { sql, transaction } = yield* Database;
  const value = answer === "allow" ? crypto.randomUUID() : null;
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(
    Effect.gen(function* () {
      if (browser?.analytics) {
        const token = yield* hash(browser.analytics);
        yield* sql`DELETE FROM visits_browsers WHERE token = ${token}`;
      }
      if (value && site) {
        const token = yield* hash(value);
        yield* sql`INSERT INTO visits_browsers (token, site, anonymous, expires)
        VALUES (${token}, ${site}, ${crypto.randomUUID()}, ${now + consentLasts})`;
      }
    }),
  );
  const address = new URL((yield* HttpServerRequest.toWeb(request)).url);
  return HttpServerResponse.empty({
    headers: {
      "Set-Cookie": writeCookie(
        { kept: "analytics", value, seconds: consentLasts / 1000 },
        address,
      ),
      "Cache-Control": "no-store",
    },
  });
}).pipe(Effect.catchCause(() => Effect.succeed(HttpServerResponse.empty({ status: 503 }))));

// No consent leaves the event anonymous. An ended session invalidates the observation.
type Identity = { readonly anonymous: string; readonly account?: string } | undefined | null;
const Journey = Context.Reference<
  (now: number, account?: string | null) => Effect.Effect<Identity, never, Call>
>("@repo/visits/Journey", { defaultValue: () => () => Effect.undefined });
export const identify = Effect.fnUntraced(function* (now: number) {
  return yield* (yield* Journey)(now);
});

const deliver = Effect.fnUntraced(
  function* (id: string | undefined) {
    const { site, send } = yield* Traffic;
    if (!site) return;
    const { sql } = yield* Database;
    const which = id ? sql`AND id = ${id}` : sql.literal("");
    const rows = yield* pending(sql`SELECT id, happened, zone, event FROM visits_pending
    WHERE site = ${site} ${which} ORDER BY queued_at LIMIT 100`);
    yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* (row) {
        if (yield* send(row.event, row.zone, row.happened))
          yield* sql`DELETE FROM visits_pending WHERE site = ${site} AND id = ${row.id}`;
      }),
      { discard: true, concurrency: 4 },
    );
  },
  Effect.catchCause(() => log.warning("Could not deliver confirmed events")),
);

export const retryPending = deliver(undefined);

export const forgetExpired = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const { sql } = yield* Database;
  yield* sql`DELETE FROM visits_browsers WHERE expires <= ${now}`;
  yield* sql`DELETE FROM visits_checkouts WHERE NOT EXISTS
    (SELECT 1 FROM visits_browsers b WHERE b.anonymous = visits_checkouts.anonymous)`;
  yield* sql`DELETE FROM visits_pending WHERE queued_at < ${now - keepPending}`;
}).pipe(Effect.orDie);

export const analyticsLayer = (
  key: Redacted.Redacted,
  current: Effect.Effect<Statement<object>, never, Call>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const traffic = yield* Traffic;
      const { site } = traffic;
      const database = yield* Database;
      const { sql } = database;
      const accountHere = Effect.gen(function* () {
        const [account] = yield* signedIn(sql`SELECT (${yield* current}) AS id`);
        return account?.id ?? null;
      });
      const journey = Effect.fnUntraced(
        function* (now: number, verified?: string | null) {
          const { browser, release, onlyReads } = yield* Call;
          if (
            !site ||
            !browser?.analytics ||
            browser.preview ||
            onlyReads ||
            release.definition.analytics?.identity !== "consent"
          )
            return;
          const token = yield* hash(browser.analytics);
          const [previous] = yield* read(sql`SELECT anonymous, account FROM visits_browsers
        WHERE site = ${site} AND token = ${token} AND expires > ${now}`);
          if (!previous) return;
          const id = verified === undefined ? yield* accountHere : verified;
          if (verified === undefined && browser.session && id === null) return null;
          const account = id && sign(key, JSON.stringify([site, id]));
          // One anonymous history can join at most one account, even on a shared computer.
          let { anonymous } = previous;
          if (previous.account !== account || verified === null) {
            if (previous.account || verified === null) anonymous = crypto.randomUUID();
            yield* sql`UPDATE visits_browsers SET anonymous = ${anonymous}, account = ${account}
          WHERE token = ${token}`;
          }
          return { anonymous, ...(account && { account }) };
        },
        database.transaction,
        Effect.catchCause(() => Effect.undefined),
      );

      const record = Effect.fnUntraced(
        function* (fact: BusinessEvent) {
          const { release, browser, onlyReads, after } = yield* Call;
          if (!site || browser?.preview || onlyReads) return;
          const { timeZone, analytics } = release.definition;
          const now = yield* Clock.currentTimeMillis;
          let event: Confirmed;
          switch (fact.kind) {
            case "account.signed_out":
              yield* journey(now, null);
              return;
            case "account.signed_in": {
              const who = yield* journey(now, fact.account);
              if (!who?.account) return;
              event = {
                kind: fact.kind,
                anonymous: who.anonymous,
                account: who.account,
                id: crypto.randomUUID(),
              };
              break;
            }
            case "checkout": {
              const who = yield* journey(now);
              if (who)
                yield* sql`INSERT OR REPLACE INTO visits_checkouts (purchase, anonymous, account)
            VALUES (${fact.order}, ${who.anonymous}, ${who.account ?? null})`;
              else yield* sql`DELETE FROM visits_checkouts WHERE purchase = ${fact.order}`;
              return;
            }
            case "order.paid": {
              const { kind, order, amount, currency } = fact;
              const [buyer] = yield* read(sql`SELECT c.anonymous, c.account FROM visits_checkouts c
            JOIN visits_browsers b ON b.anonymous = c.anonymous
            WHERE c.purchase = ${order} AND b.site = ${site} AND b.expires > ${now}`);
              const who = analytics?.identity === "consent" && buyer;
              event = {
                kind,
                order,
                amount,
                currency,
                ...(who && {
                  anonymous: who.anonymous,
                  ...(who.account && { account: who.account }),
                }),
              };
              yield* sql`DELETE FROM visits_checkouts WHERE purchase = ${order}`;
              break;
            }
            case "form.submitted":
              event = { ...fact, ...(yield* journey(now)) };
              break;
          }
          const id = eventId(event);
          const at = fact.kind === "order.paid" ? fact.at : now;
          yield* sql`INSERT INTO visits_pending (site, id, queued_at, happened, zone, event)
        VALUES (${site}, ${id}, ${now}, ${at}, ${timeZone}, ${JSON.stringify(event)}) ON CONFLICT DO NOTHING`;
          // A later step can still roll back the transaction. Re-read the committed row.
          after(
            deliver(id).pipe(
              Effect.provideService(Database, database),
              Effect.provideService(Traffic, traffic),
            ),
          );
        },
        Effect.catchCause(() => log.warning("Could not save a confirmed event")),
      );
      return Context.make(Measurements, record).pipe(Context.add(Journey, journey));
    }),
  );
