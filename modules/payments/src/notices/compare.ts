import { Call, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { names } from "../books/names.ts";
import { newAttempt, type Attempt } from "../books/rows.ts";
import { actAt, compareJob } from "../jobs.ts";
import { checkoutFor } from "../page/checkout.ts";
import { offerFor } from "../page/offer.ts";
import { type History, type PaymentProvider, ProviderUnclear } from "../provider/index.ts";
import { Providers, providersIn, providerTitle } from "../providers.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { nextPaymentId, nextPaymentOf } from "../renewing/next-payment.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isWatched } from "../rules/attempts.ts";
import { settle } from "../settling/settle.ts";
import { connectProvider } from "./webhooks.ts";

const hour = 3_600_000;
/** Something that began before the last comparison can have been paid after it. */
const overlap = 24 * hour;
/** No payment needs more tries than this at one provider. */
const mostTries = 12;
/**
 * Money that Pakshi didn't know is settled like a new payment, with up to eighty statements. A run
 * settles this many, so that it ends soon, and the next one goes on with the rest.
 */
const mostAtOnce = 10;
/** A bank can change its mind about a dispute that the owner has won. */
const appealsWithin = 120 * 24 * hour;
/** The buyer's bank sends a refund back within some weeks, for example if the card is closed. */
const returnedWithin = 45 * 24 * hour;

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
 * its data is from, so its books are compared once before that. `true` if they had to be. It fails
 * while there is more to compare than one run can do.
 */
export const compareAfterRestore = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Books;
  const { account } = yield* (yield* Providers).get(name);
  const [restore] = yield* sql`SELECT 1 FROM pakshi_restores WHERE restored_at > coalesce(
    (SELECT until FROM payments_compared WHERE provider = ${name} AND account = ${account}), 0)`;
  if (!restore) return false;
  if (yield* compare(name)) return true;
  return yield* new ProviderUnclear({
    message: "Pakshi is still comparing its books after a backup was put back.",
    keyRefused: false,
  });
});

/** `false` if there is more to do. Another run does it soon. */
const compare = Effect.fnUntraced(function* (name: string) {
  const provider = yield* (yield* Providers).get(name);
  const { sql, save, attempts, alertStaff } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { account } = provider;
  const [last] = yield* sql<{ until: number }>`SELECT until FROM payments_compared
    WHERE provider = ${name} AND account = ${account}`;
  const [restore] = yield* sql<{ from: number | null }>`SELECT min(taken_at) AS "from"
    FROM pakshi_restores WHERE restored_at > ${last?.until ?? 0}`;
  if (restore?.from != null) {
    // An older database has lost the secret that the provider signs its notices with.
    yield* connectProvider(name).pipe(
      Effect.catchTag(["ProviderRefused", "ProviderUnclear"], (error) =>
        Effect.logWarning("A provider may not send its notices", error),
      ),
    );
    // It also forgot which refunds a bank has sent back since, and no provider lists those.
    yield* sql`UPDATE payments_refunds SET look_at = ${now}
      WHERE state = 'done' AND counts_at IS NOT NULL AND done_at > ${restore.from - returnedWithin}
        AND attempt_id IN (SELECT id FROM payments_attempts WHERE provider = ${name})`;
  }
  if (provider.history) {
    // The first comparison can fail, so the next one begins with the first payment.
    const [first] = yield* sql<{ at: number | null }>`SELECT min(created_at) AS at
      FROM payments_attempts WHERE provider = ${name} AND account = ${account}`;
    const since = last?.until ?? restore?.from ?? first?.at ?? now;
    const { paid, takenBack } = yield* provider.history(new Date(since - overlap));
    if (!(yield* findPaid(name, provider, paid))) {
      const { save: saveJob } = yield* Jobs;
      yield* save(together(yield* saveJob(compareJob, {}, { key: "soon" })));
      return false;
    }
    // A bank can decide long after the dispute began, when the history no longer has it.
    const changed = yield* attempts.find(sql`provider = ${name} AND (
      reference IN (SELECT value FROM json_each(${JSON.stringify(takenBack)}))
      OR id IN (SELECT attempt_id FROM payments_refunds
        WHERE kind = 'dispute' AND (cause ->> 'decided' IS NULL
          OR cause ->> 'decided' = 'won' AND created_at > ${now - appealsWithin})))`);
    for (const attempt of changed.slice(0, mostAtOnce)) yield* compareTakenBack(attempt);
    yield* save(
      together(
        yield* Effect.forEach(changed.slice(mostAtOnce), ({ id }) =>
          // The clock sends these together. Each one by itself would be a question more.
          actAt("taken_back", id, now + 1),
        ),
      ),
    );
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
  return true;
});

/** Settles what was paid without Pakshi knowing. `false` if more was forgotten than fits into one run. */
const findPaid = Effect.fnUntraced(function* (
  name: string,
  provider: PaymentProvider,
  paid: readonly Paid[],
) {
  const { sql, attempts } = yield* Books;
  const { isOurs } = yield* names;
  let left = paid.filter(({ id }) => isOurs(id));
  let room = mostAtOnce;
  // A plan can have renewed several times since the backup, each time with a name of its own.
  for (;;) {
    const known = new Map(
      (yield* attempts.find(
        sql`id IN (SELECT value FROM json_each(${JSON.stringify(left.map(({ id }) => id))}))`,
      )).map((attempt) => [attempt.id, attempt]),
    );
    const lost = left.filter(({ id }) => !known.has(id));
    const meanings = lost.length ? yield* namesOfWhatIsOpen : new Map<string, Meaning>();
    const found = lost.flatMap((one) => {
      const meaning = meanings.get(one.id);
      return meaning ? [again(writeDownAgain(name, provider, one, meaning))] : [];
    });
    for (const one of found.slice(0, room)) yield* settle(yield* one);
    room -= found.length;
    if (room < 0) return false;
    yield* lookAtUnpaid([...known.values()], room);
    left = lost.filter(({ id }) => !meanings.has(id));
    if (!found.length) break;
  }
  return yield* reportUnknown(provider, left, room);
});

/**
 * These counted as unpaid, and the provider knows better. The clock takes those that find no `room`,
 * because some never change, and they mustn't hold up a comparison.
 */
const lookAtUnpaid = Effect.fnUntraced(function* (known: readonly Attempt[], room: number) {
  const { save, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  // The clock asks about what is on its way in any case.
  const unpaid = known.filter(({ state }) => state !== "paid" && state !== "processing");
  yield* save(
    together(
      unpaid.map(
        (attempt) =>
          !isWatched(attempt) && attempts.change(attempt, { state: "late", lookAt: now }),
      ),
      yield* Effect.forEach(unpaid.slice(room), ({ id }) => actAt("attempt", id, now + 1)),
    ),
  ).pipe(
    // One of them has changed at this moment. The next comparison finds the others.
    Effect.catchTag("RuleBroken", () => Effect.void),
  );
  for (const { id } of unpaid.slice(0, room)) yield* settle(id);
});

/** What a name that isn't in the database would be for. */
interface Meaning {
  readonly about: "checkout" | "charge";
  /** The ID of the payment. */
  readonly payment: string;
  /** The subscription whose next period it pays for, if nobody was asked for that yet. */
  readonly plan: string | null;
  readonly number: number;
}

/** Works out the names of all payments that could have been made since a backup. */
const namesOfWhatIsOpen = Effect.gen(function* () {
  const { sql, subscriptions } = yield* Books;
  const all = yield* names;
  const open = yield* sql<{ id: string }>`SELECT id FROM payments
    WHERE state IN ('open', 'waiting', 'processing')`;
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting')
    AND next_payment IS NULL`);
  const candidates = [
    ...open.map(({ id }) => ({ payment: id, plan: null })),
    ...(yield* Effect.forEach(plans, (one) =>
      Effect.map(nextPaymentId(all, one), (payment) => ({ payment, plan: one.id })),
    )),
  ];
  const meanings = new Map<string, Meaning>();
  for (const candidate of candidates)
    for (const about of ["checkout", "charge"] as const)
      for (let number = 0; number < mostTries; number += 1)
        meanings.set(yield* all.nameFor(about, candidate.payment, number), {
          ...candidate,
          about,
          number,
        });
  return meanings;
});

/** The payment, and the plan whose next period it pays for. */
const readMeaning = Effect.fnUntraced(function* ({ payment: id, plan }: Meaning) {
  const { payments, subscriptions } = yield* Books;
  const known = yield* payments.one(id);
  const renews = yield* subscriptions.one(plan);
  if (renews && renews.nextPayment === null) return { ...(yield* nextPaymentOf(renews)), renews };
  if (known) return { payment: known, isNew: false, renews: null };
  return yield* Effect.die(new Error(`There is no payment ${id}.`));
});

/** Saves an attempt that a restored database had lost. */
const writeDownAgain = Effect.fnUntraced(function* (
  providerName: string,
  provider: PaymentProvider,
  { id, reference, amount }: Paid,
  meaning: Meaning,
) {
  const { save, payments, subscriptions, attempts, note } = yield* Books;
  const { about, number } = meaning;
  const { payment, isNew, renews } = yield* readMeaning(meaning);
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
      renews && [
        isNew
          ? payments.insert({ ...payment, state: "processing" })
          : payments.change(payment, { state: "processing", closedBecause: null }),
        subscriptions.change(renews, { nextPayment: payment.id }),
      ],
      attempts.insert(
        newAttempt({
          id,
          paymentId: payment.id,
          subscriptionId: payment.subscriptionId,
          kind: about,
          number,
          provider: providerName,
          account: provider.account,
          amount: amount.minorUnits,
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
  return id;
});

/**
 * Nobody can know what this was for. It may have been another plan, so nothing is charged to these
 * buyers any more without their approval. `false` if there is no room for all of them.
 */
const reportUnknown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  paid: readonly Paid[],
  room: number,
) {
  const { sql } = yield* Books;
  const told = new Set(
    (yield* sql<{ about: string }>`SELECT about FROM payments_attention WHERE about IN
      (SELECT value FROM json_each(${JSON.stringify(paid.map(aboutUnknown))}))`).map(
      ({ about }) => about,
    ),
  );
  const news = paid.filter((one) => !told.has(aboutUnknown(one)));
  for (const one of news.slice(0, room)) yield* again(tellOfUnknown(provider, one));
  return news.length <= room;
});

const aboutUnknown = ({ id }: Pick<Paid, "id">) => `unknown:${id}`;

const tellOfUnknown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, amount, email }: Paid,
) {
  const { sql, save, subscriptions, alertStaff, note } = yield* Books;
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND renews = 1
    AND needs_buyer = 0 AND lower(buyer_email) = ${email?.toLowerCase() ?? null}`);
  yield* save(
    together(
      yield* Effect.forEach(plans, (one) => saveSubscription(one, { needsBuyer: true })),
      yield* Effect.forEach(plans, (one) =>
        note({ subscription: one.id }, { _tag: "needs_buyer" }),
      ),
      yield* alertStaff(
        aboutUnknown({ id }),
        {},
        { _tag: "unknown_money", amount, provider: provider.name, email, reference: id },
      ),
    ),
  );
});
