import { day } from "@repo/definition/values";
import { log, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { Providers } from "../providers.ts";
import { siteTimeZone } from "../site.ts";

/** A provider can write a payout down some days after it was made. */
const overlap = 3 * day;

const Time = Schema.Struct({ at: Schema.NullOr(Schema.Int) });
const readTime = rowsOf(Time);

/** So long it can go wrong before staff hear of it. */
const patience = 3 * day;

/**
 * Reads what was in the payouts since the last time, once a day, and sooner while there is more. The
 * books don't need it. It is for whoever compares them with the bank statement.
 */
export const readPayouts = Effect.fnUntraced(function* (name: string) {
  // The comparison that runs before this says so if the keys are missing.
  const known = yield* Effect.option((yield* Providers).get(name));
  if (known._tag === "None") return;
  const { payouts, account, name: provider } = known.value;
  if (!payouts) return;
  const { sql, solved, alertOnce } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const [last] = yield* readTime(sql`SELECT payouts_until AS at FROM payments_compared
    WHERE provider = ${name} AND account = ${account}`);
  if ((last?.at ?? 0) > now - day) return;
  const [first] = yield* readTime(sql`SELECT min(paid_at) AS at FROM payments_attempts
    WHERE provider = ${name} AND account = ${account} AND state = 'paid'`);
  const since = last?.at ?? first?.at;
  if (since == null) return;
  const timeZone = yield* siteTimeZone;
  const unread = `payouts:${name}:${since}`;
  yield* payouts({ since: new Date(since - overlap), beyond: new Date(since) }).pipe(
    Effect.flatMap(({ settled, until }) =>
      transaction(
        Effect.gen(function* () {
          for (const { payout, amount, ...one } of settled)
            yield* sql`INSERT INTO payments_settled ${sql.insert({
              ...one,
              provider: name,
              account,
              amount: amount.minorUnits,
              currency: amount.currency,
              payout: payout.id,
              paid_out_at:
                typeof payout.at === "string"
                  ? Temporal.PlainDate.from(payout.at).toZonedDateTime(timeZone).epochMilliseconds
                  : payout.at.getTime(),
            })} ON CONFLICT DO UPDATE SET payout = excluded.payout, paid_out_at = excluded.paid_out_at`;
          yield* sql`UPDATE payments_compared SET payouts_until = ${until.getTime()}
            WHERE provider = ${name} AND account = ${account}`;
          yield* solved(unread);
        }),
      ),
    ),
    Effect.catchTag(
      "ProviderUnclear",
      Effect.fnUntraced(function* (error) {
        yield* log.warning("Pakshi couldn't read the payouts of a provider", error);
        if (since < now - patience)
          yield* alertOnce(unread, {}, { _tag: "payouts_unread", provider, since });
      }),
    ),
  );
});
