import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { isOurs, nameFor } from "../books/names.ts";
import { newAttempt, type Payment } from "../books/rows.ts";
import { checkoutFor } from "../page/checkout.ts";
import { offerFor } from "../page/offer.ts";
import type { History, PaymentProvider } from "../provider/index.ts";
import { Providers, providersIn, providerTitle } from "../providers.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { nextPaymentOf } from "../renewing/next-payment.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isWatched } from "../rules/attempts.ts";
import { settle } from "../settling/settle.ts";
import { connectProvider } from "./webhooks.ts";

const hour = 3_600_000;
/** Something that began before the last comparison can have been paid after it. */
const overlap = 24 * hour;
/** No payment needs more tries than this at one provider. */
const mostTries = 12;

type Paid = History["paid"][number];

/**
 * Compares Pakshi's books with those of each provider, from the last comparison on. After a restore
 * that time is as old as the backup, so everything that was paid since then is found again.
 */
export const compareAll = Effect.gen(function* () {
  const { sql, save, alertStaff, solved } = yield* Books;
  const { missing } = yield* Providers;
  for (const name of providersIn((yield* Call).release.definition)) {
    // A company that the owner has yet to sign up with has no books, and nobody has to hear of it.
    if ((yield* missing(name)).length) {
      const [used] = yield* sql`SELECT 1 FROM payments_attempts WHERE provider = ${name} LIMIT 1`;
      if (!used) continue;
    }
    const compared = yield* compare(name).pipe(
      Effect.as(null),
      Effect.catchTag("ProviderUnclear", (error) =>
        // Its time stays as it was, so the next run looks at everything since then.
        Effect.as(
          Effect.logWarning("Pakshi couldn't compare its books with a provider", error),
          error,
        ),
      ),
    );
    if (compared === null) yield* save(together(yield* solved(`keys:${name}`)));
    else if (compared.keyRefused)
      yield* save(
        together(
          yield* alertStaff(
            `keys:${name}`,
            {},
            {
              _tag: "keys_refused",
              provider: yield* providerTitle(name),
              said: compared.message,
            },
          ),
        ),
      );
  }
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
  const { sql, save, attempts, alertStaff } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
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
      const [attempt] = yield* attempts.find(sql`reference = ${reference}`);
      if (attempt) yield* compareTakenBack(attempt);
    }
    // A bank can decide long after the dispute began, when the history no longer has it.
    const disputed = yield* attempts.find(sql`provider = ${name} AND id IN (
      SELECT attempt_id FROM payments_refunds
      WHERE kind = 'dispute' AND cause ->> 'decided' IS NULL)`);
    for (const attempt of disputed) yield* compareTakenBack(attempt);
  } else if (restore?.from != null)
    yield* save(
      together(
        yield* alertStaff(
          `compare:${name}`,
          {},
          { _tag: "compare_by_hand", provider: provider.name, since: restore.from },
        ),
      ),
    );
  yield* sql`INSERT INTO payments_compared (provider, account, until)
    VALUES (${name}, ${account}, ${now})
    ON CONFLICT (provider, account) DO UPDATE SET until = excluded.until`;
});

/** What a name that isn't in the database would be for. */
interface Meaning {
  readonly about: "checkout" | "charge";
  readonly payment: Payment;
  readonly isNew: boolean;
  readonly number: number;
}

/** Works out the names of all payments that could have been made since a backup. */
const namesOfWhatIsOpen = Effect.fnUntraced(function* (paid: readonly Paid[]) {
  const { sql, payments, subscriptions, attempts } = yield* Books;
  const unknown = yield* Effect.filter(paid, ({ id }) =>
    Effect.gen(function* () {
      return !(yield* attempts.one(id)) && (yield* isOurs(id));
    }),
  );
  const meanings = new Map<string, Meaning>();
  if (!unknown.length) return meanings;
  const open = (yield* payments.find(
    sql`state IN ('open', 'waiting', 'processing') OR closed_because = 'failed'`,
  )).map((payment) => ({ payment, isNew: false }));
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting')
    AND next_payment IS NULL`);
  const renewals = yield* Effect.forEach(plans, nextPaymentOf);
  for (const candidate of [...open, ...renewals])
    for (const about of ["checkout", "charge"] as const)
      for (let number = 0; number < mostTries; number += 1)
        meanings.set(yield* nameFor(about, candidate.payment.id, number), {
          ...candidate,
          about,
          number,
        });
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
  const { save, attempts } = yield* Books;
  const known = yield* attempts.one(paid.id);
  if (known) {
    if (known.state === "paid") return true;
    // It counted as unpaid, and the provider knows better.
    if (!isWatched(known))
      yield* save(
        attempts.change(known, { state: "late", lookAt: yield* Clock.currentTimeMillis }),
      );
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
  { id, reference, amount }: Paid,
  { payment, isNew, about, number }: Meaning,
) {
  const { save, payments, subscriptions, attempts, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const shown =
    payment.every !== null && payment.subscriptionId === null
      ? yield* offerFor(payment, now)
      : null;
  const deal = shown?.kind === "offer" ? shown.offer.deal : payment.deal;
  const one = yield* subscriptions.one(payment.subscriptionId);
  const asked =
    about === "charge"
      ? {
          id,
          amount,
          buyer: { email: payment.buyerEmail, name: payment.buyerName },
          description: payment.title,
          method: one?.method ?? { reference: "", label: "" },
        }
      : yield* checkoutFor(payment, {
          id,
          amount,
          expiresAt: now,
          keepsCard: payment.every !== null,
          language: payment.language,
        });
  yield* save(
    together(
      isNew && [
        payments.insert({ ...payment, state: "processing" }),
        one && subscriptions.change(one, { nextPayment: payment.id }),
      ],
      payment.state === "closed" &&
        payments.update(payment.id, { state: "open", closedBecause: null }),
      attempts.insert(
        newAttempt({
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
          lookAt: now,
          createdAt: now,
        }),
      ),
      yield* note(
        { payment: payment.id, subscription: payment.subscriptionId },
        { _tag: "found", provider: provider.name },
      ),
    ),
  );
});

/**
 * Nobody can know what this was for. It may have been another plan, so nothing is charged to this
 * buyer any more without their approval.
 */
const reportUnknown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, amount, email }: Paid,
) {
  const { sql, save, subscriptions, alertStaff, note } = yield* Books;
  const about = `unknown:${id}`;
  if ((yield* sql`SELECT 1 FROM payments_attention WHERE about = ${about}`).length) return;
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND renews = 1
    AND needs_buyer = 0 AND lower(buyer_email) = ${email?.toLowerCase() ?? null}`);
  yield* save(
    together(
      yield* Effect.forEach(plans, (one) => saveSubscription(one, { needsBuyer: true })),
      yield* Effect.forEach(plans, (one) =>
        note({ subscription: one.id }, { _tag: "needs_buyer" }),
      ),
      yield* alertStaff(
        about,
        {},
        { _tag: "unknown_money", amount, provider: provider.name, email, reference: id },
      ),
    ),
  );
});
