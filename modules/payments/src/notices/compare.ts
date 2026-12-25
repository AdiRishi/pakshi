import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { again, Books } from "../books/books.ts";
import { isOurs, nameFor } from "../books/names.ts";
import type { Attempt, Payment } from "../books/rows.ts";
import { moneyText } from "../money-text.ts";
import { offerFor } from "../page/offer.ts";
import type { History, PaymentProvider } from "../provider/index.ts";
import { connectProvider, Providers, siteAddress } from "../providers.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { nextPaymentOf } from "../renewing/next-payment.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isWatched } from "../rules/attempts.ts";
import { settle } from "../settling/settle.ts";

const hour = 3_600_000;
/** Something that began before the last comparison can have been paid after it. */
const overlap = 24 * hour;
/** No payment needs more tries than this at one provider. */
const mostTries = 12;

type Paid = History["paid"][number];

const providerNames = Effect.map(Call, ({ release }) => [
  ...new Set(Object.values(release.definition.payments?.currencies ?? {})),
]);

/**
 * Compares Pakshi's books with those of each provider, from the last comparison on. After a restore
 * that time is as old as the backup, so everything that was paid since then is found again.
 */
export const compareAll = Effect.gen(function* () {
  const { alertStaff, solved } = yield* Books;
  for (const name of yield* providerNames)
    yield* compare(name).pipe(
      Effect.andThen(solved(`keys:${name}`)),
      Effect.catchTag("ProviderUnclear", (error) =>
        // Its time stays as it was, so the next run looks at everything since then.
        Effect.andThen(
          Effect.logWarning("Pakshi couldn't compare its books with a provider", error),
          error.keyRefused ? alertStaff(`keys:${name}`, {}, error.message) : Effect.void,
        ),
      ),
    );
});

/**
 * For whoever is about to take money. A database that was put back doesn't know what was paid after
 * its data is from, so its books are compared once before that. `true` if they had to be.
 */
export const compareAfterRestore = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Books;
  const { account } = yield* (yield* Providers).get(name);
  const [restore] = yield* sql`SELECT 1 FROM pakshi_restores WHERE restored_at > coalesce(
    (SELECT until FROM payments_compared WHERE provider = ${name} AND account = ${account}), 0)`;
  if (restore) yield* compare(name);
  return restore !== undefined;
});

const compare = Effect.fnUntraced(function* (name: string) {
  const provider = yield* (yield* Providers).get(name);
  const { sql, now, alertStaff } = yield* Books;
  const { account } = provider;
  const [last] = yield* sql<{ until: number }>`SELECT until FROM payments_compared
    WHERE provider = ${name} AND account = ${account}`;
  const [restore] = yield* sql<{ from: number | null }>`SELECT min(taken_at) AS "from"
    FROM pakshi_restores WHERE restored_at > ${last?.until ?? 0}`;
  // An older database has lost the secret that the provider signs its notices with.
  if (restore?.from != null)
    yield* connectProvider(name).pipe(
      Effect.catchTag(["ProviderRefused", "ProviderUnclear"], (error) =>
        Effect.logWarning("A provider may not send its notices", error),
      ),
    );
  if (provider.history) {
    const since = last?.until ?? restore?.from ?? now;
    const { paid, takenBack } = yield* provider.history(new Date(since - overlap));
    // A plan can have renewed several times since the backup, each time with a name of its own.
    let left = paid;
    for (;;) {
      const names = yield* namesOfWhatIsOpen(left);
      const missing: Paid[] = [];
      for (const one of left)
        if (!(yield* recognize(name, provider, one, names))) missing.push(one);
      if (missing.length === left.length) break;
      left = missing;
    }
    for (const one of left) yield* again(reportUnknown(provider, one));
    for (const reference of takenBack) {
      const [attempt] = yield* (yield* Books).attempts(sql`reference = ${reference}`);
      if (attempt) yield* compareTakenBack(attempt);
    }
  } else if (restore?.from != null)
    yield* alertStaff(
      `compare:${name}`,
      {},
      `This database was put back, and ${provider.name} can't say what was paid since ${new Date(restore.from).toISOString()}. Compare its list with this one.`,
    );
  yield* sql`INSERT INTO payments_compared (provider, account, until)
    VALUES (${name}, ${account}, ${now})
    ON CONFLICT (provider, account) DO UPDATE SET until = excluded.until`;
});

/** What a name that isn't in the database would be for. */
interface Meaning {
  readonly payment: Payment;
  readonly isNew: boolean;
  readonly number: number;
}

/** Works out the names of all payments that could have been made since a backup. */
const namesOfWhatIsOpen = Effect.fnUntraced(function* (paid: readonly Paid[]) {
  const books = yield* Books;
  const { sql } = books;
  const unknown = [];
  for (const one of paid)
    if (!(yield* books.attempt(one.id)) && (yield* isOurs(one.id))) unknown.push(one);
  const meanings = new Map<string, Meaning>();
  if (!unknown.length) return meanings;
  const open = (yield* books.payments(
    sql`state IN ('open', 'waiting', 'processing') OR closed_because = 'failed'`,
  )).map((payment) => ({ payment, isNew: false }));
  const plans = yield* books.subscriptions(sql`state IN ('active', 'waiting')
    AND next_payment IS NULL`);
  const renewals = yield* Effect.forEach(plans, (one) => nextPaymentOf(books, one));
  for (const candidate of [...open, ...renewals])
    for (const about of ["checkout", "charge"])
      for (let number = 0; number < mostTries; number += 1)
        meanings.set(yield* nameFor(about, candidate.payment.id, number), { ...candidate, number });
  return meanings;
});

/** `true` once the database knows what this money was for. */
const recognize = Effect.fnUntraced(function* (
  providerName: string,
  provider: PaymentProvider,
  paid: Paid,
  names: ReadonlyMap<string, Meaning>,
) {
  if (!(yield* isOurs(paid.id))) return true;
  const books = yield* Books;
  const known = yield* books.attempt(paid.id);
  if (known) {
    if (known.state === "paid") return true;
    // It counted as unpaid, and the provider knows better.
    if (!isWatched(known))
      yield* books.batch([
        books.attemptUnchanged(known),
        books.update("payments_attempts", known.id, { state: "late", lookAt: books.now }),
      ]);
    yield* settle(known.id);
    return true;
  }
  const meaning = names.get(paid.id);
  if (!meaning) return false;
  yield* again(writeDownAgain(providerName, provider, paid, meaning));
  yield* settle(paid.id);
  return true;
});

/** Saves an attempt that a restored database had lost. */
const writeDownAgain = Effect.fnUntraced(function* (
  providerName: string,
  provider: PaymentProvider,
  { about, id, reference, amount }: Paid,
  { payment, isNew, number }: Meaning,
) {
  const books = yield* Books;
  const { now, insert, update, note } = books;
  const shown =
    payment.every !== null && payment.subscriptionId === null
      ? yield* offerFor(payment, now)
      : null;
  const deal = shown?.kind === "offer" ? shown.offer.deal : payment.deal;
  const one =
    payment.subscriptionId === null ? null : yield* books.subscription(payment.subscriptionId);
  const buyer = { email: payment.buyerEmail, name: payment.buyerName };
  const asked = {
    id,
    amount,
    buyer,
    ...(about === "charge"
      ? { description: payment.title, method: one?.method ?? { reference: "", label: "" } }
      : {
          lines: [{ title: payment.title, amount }],
          returnUrl: new URL(`/pakshi/pay/${payment.secret}/back`, yield* siteAddress).href,
          expiresAt: new Date(now),
          language: payment.language,
          agreement:
            payment.every === null
              ? null
              : {
                  every: payment.every,
                  amount: { minor: payment.price, currency: payment.currency },
                  most: { minor: payment.price, currency: payment.currency },
                  description: payment.title,
                },
          reference: null,
        }),
  };
  yield* books.batch([
    ...(isNew ? [insert("payments", { ...payment, state: "processing" })] : []),
    ...(one && isNew
      ? [
          books.unchanged("payments_subscriptions", one),
          update("payments_subscriptions", one.id, { nextPayment: payment.id }),
        ]
      : []),
    ...(!isNew && payment.state === "closed"
      ? [update("payments", payment.id, { state: "open", closedBecause: null })]
      : []),
    insert("payments_attempts", {
      id,
      paymentId: payment.id,
      subscriptionId: payment.subscriptionId,
      kind: about,
      number,
      provider: providerName,
      account: provider.account,
      amount: amount.minor,
      currency: amount.currency,
      asked: JSON.stringify(asked),
      terms: payment.terms,
      deal,
      // Not "asked", so that nobody asks for this charge a second time.
      state: "processing",
      theirs: reference,
      reference: null,
      reason: null,
      expiresAt: null,
      lookAt: now,
      looks: 0,
      createdAt: now,
      paidAt: null,
    } satisfies Attempt),
    note(
      { payment: payment.id, subscription: payment.subscriptionId },
      `${provider.name} says that this was paid, and Pakshi's database didn't know. It may be from before a restore.`,
    ),
  ]);
});

/**
 * Nobody can know what this was for. It may have been another plan, so nothing is charged to this
 * buyer any more without their approval.
 */
const reportUnknown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, amount, email }: Paid,
) {
  const books = yield* Books;
  const { sql, batch, alertStaff, note, unchanged } = books;
  const about = `unknown:${id}`;
  if ((yield* sql`SELECT 1 FROM payments_attention WHERE about = ${about}`).length) return;
  const plans = yield* books.subscriptions(sql`state IN ('active', 'waiting') AND renews = 1
    AND needs_buyer = 0 AND lower(buyer_email) = ${email?.toLowerCase() ?? null}`);
  const statements: Statement<object>[] = [];
  for (const one of plans)
    statements.push(
      unchanged("payments_subscriptions", one),
      ...(yield* saveSubscription(books, one, { needsBuyer: true })),
      note(
        { subscription: one.id },
        "The buyer paid for something that this database doesn't know, so they approve the next payment themselves.",
      ),
    );
  yield* batch([
    ...statements,
    alertStaff(
      about,
      {},
      `${email ?? "Somebody"} paid ${moneyText(amount, "en")} with ${provider.name}, and this database doesn't know what for. That happens after a restore. Look for ${id} there. Give the money back, or give them what they bought.`,
    ),
  ]);
});
