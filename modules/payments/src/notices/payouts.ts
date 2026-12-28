import { day } from "@repo/definition/values";
import { log, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { aboutPayout } from "../books/story.ts";
import type { FailedPayout } from "../provider/index.ts";
import { Providers, providerTitle } from "../providers.ts";
import { siteTimeZone } from "../site.ts";

/** A provider can write a payout down some days after it was made. */
const overlap = 3 * day;

const Time = Schema.Struct({ at: Schema.NullOr(Schema.Int) });
const readTime = rowsOf(Time);

const Known = Schema.Struct({
  id: Schema.String,
  paidOutAt: Schema.Int,
  failedAt: Schema.NullOr(Schema.Int),
  checked: Schema.NullOr(Schema.String),
  checkedBy: Schema.NullOr(Schema.String),
  minorUnits: Schema.Int,
  currency: Schema.String,
});
const readKnown = rowsOf(Known);

interface Account {
  readonly name: string;
  readonly account: string;
  readonly title: string;
  readonly timeZone: string;
  /** When Pakshi's first payment arrived there. An earlier payout has nothing to do with this site. */
  readonly since: number;
}

const timeOf = (at: Date | string, timeZone: string) =>
  typeof at === "string"
    ? Temporal.PlainDate.from(at).toZonedDateTime(timeZone).epochMilliseconds
    : at.getTime();

/** Staff hear of it once, also if no payout of that name was ever in the books. */
const writeFailed = Effect.fnUntraced(function* (
  { name, account, title: provider, timeZone, since }: Account,
  { id: reference, at, said, amount, paidOutAt }: FailedPayout,
) {
  const { sql, alertStaff, alertOnce } = yield* Books;
  const id = yield* nameFor("payout", name, account, reference);
  const [known] = yield* readKnown(sql`SELECT p.id, p.paid_out_at AS paidOutAt,
      p.failed_at AS failedAt, p.checked, p.checked_by AS checkedBy,
      sum(s.amount - s.fee) AS minorUnits, s.currency
    FROM payments_payouts p JOIN payments_settled s ON s.payout = p.id
    WHERE p.id = ${id} GROUP BY p.id`);
  const failed = { _tag: "payout_failed", reference, provider, said } as const;
  if (!known) {
    const due = timeOf(paidOutAt, timeZone);
    if (due < since - day) return;
    const alert = { ...failed, payout: null, amount, since: due, seenBy: null };
    return yield* alertOnce(aboutPayout(id), {}, alert);
  }
  if (known.failedAt !== null) return;
  const { minorUnits, currency, checked, checkedBy } = known;
  const failedAt = at?.getTime() ?? (yield* Clock.currentTimeMillis);
  yield* sql`UPDATE payments_payouts SET failed_at = ${failedAt} WHERE id = ${id}`;
  yield* alertStaff(
    aboutPayout(id),
    {},
    {
      ...failed,
      payout: id,
      amount: { minorUnits, currency },
      since: known.paidOutAt,
      seenBy: checked === "arrived" ? checkedBy : null,
    },
  );
});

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
  const begins = first?.at;
  if (begins == null) return;
  const since = last?.at ?? begins;
  const timeZone = yield* siteTimeZone;
  const unread = `payouts:${name}:${since}`;
  yield* payouts({ since: new Date(since - overlap), beyond: new Date(since) }).pipe(
    Effect.flatMap(({ settled, failed, until }) =>
      transaction(
        Effect.gen(function* () {
          for (const [reference, items] of Map.groupBy(settled, ({ payout }) => payout.id)) {
            const id = yield* nameFor("payout", name, account, reference);
            const at = items[0]?.payout.at ?? until;
            yield* sql`INSERT INTO payments_payouts ${sql.insert({
              id,
              provider: name,
              account,
              reference,
              paid_out_at: timeOf(at, timeZone),
            })} ON CONFLICT (id) DO UPDATE SET paid_out_at = excluded.paid_out_at, failed_at = NULL`;
            for (const { amount, ...one } of items)
              yield* sql`INSERT INTO payments_settled ${sql.insert({
                ...one,
                provider: name,
                account,
                amount: amount.minorUnits,
                currency: amount.currency,
                payout: id,
              })} ON CONFLICT DO UPDATE SET payout = excluded.payout`;
          }
          const title = yield* providerTitle(name);
          const from = { name, account, title, timeZone, since: begins };
          for (const one of failed) yield* writeFailed(from, one);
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
