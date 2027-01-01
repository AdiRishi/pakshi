import { day, hour } from "@repo/definition/time";
import { Call, isOneOf, rowsOf, transaction, log } from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Books } from "../books/books.ts";
import { names } from "../books/names.ts";
import { newAttempt, type Attempt } from "../books/rows.ts";
import { aboutUnknown, Alert } from "../books/story.ts";
import { compareAgain, compareSoon, doAt, settleJob, takenBackJob } from "../jobs.ts";
import { checkoutFor } from "../page/checkout.ts";
import { offerFor } from "../page/offer.ts";
import {
  type History,
  type PaymentProvider,
  ProviderUnclear,
  type TakenBack,
} from "../provider/index.ts";
import {
  Providers,
  providersIn,
  providerTitle,
  readTakenBack,
  RefundCurrencyMismatch,
} from "../providers.ts";
import { returnedWithin, verifyReturnNow } from "../refunding/outcome.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { nextPaymentId, nextPaymentOf, requestPayment } from "../renewing/next-payment.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { takenByHand } from "../rules/by-hand.ts";
import { isLastPart } from "../rules/renewals.ts";
import { goneIn } from "../rules/taken-back.ts";
import { settle } from "../settling/settle.ts";
import { asPaidBy } from "../settling/whose.ts";
import { needsAccount } from "../starting/buyer.ts";
import { saleOf } from "../starting/sale.ts";
import { readPayouts } from "./payouts.ts";
import { connectProvider } from "./webhooks.ts";

/** Something that began before the last comparison can have been paid after it. */
const overlap = day;
/**
 * Money that Pakshi didn't know is settled like a new payment, with up to eighty statements. A run
 * settles this many, so that it ends soon, and the next one goes on with the rest.
 */
const mostAtOnce = 10;
/** A bank can change its mind about a dispute that the owner has won. */
const appealsWithin = 120 * day;

type HistoryPayment = History["paid"][number];
type Collected = Exclude<HistoryPayment, { readonly pendingSince: number }>;

/**
 * Compares Pakshi's books with those of each provider, from the last comparison on. After a restore
 * that time is as old as the backup, so everything that was paid since then is found again.
 */
export const compareAll = Effect.fnUntraced(function* (tries: number) {
  yield* rememberOwnMoney;
  const { sql, alertStaff, solved } = yield* Books;
  const { missing } = yield* Providers;
  let isSilent = false;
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
        Effect.as(log.warning("Pakshi couldn't compare its books with a provider", error), error),
      ),
    );
    if (compared === null) {
      yield* solved(`keys:${name}`);
      yield* readPayouts(name);
    } else if (compared.keyRefused)
      yield* alertStaff(
        `keys:${name}`,
        {},
        {
          _tag: "keys_refused",
          provider: yield* providerTitle(name),
          said: compared.message,
        },
      );
    else isSilent = true;
  }
  if (isSilent) yield* compareAgain(tries);
});

/** No provider knows of the money that staff took themselves, so they hear what to look for. */
const rememberOwnMoney = Effect.gen(function* () {
  const { sql, alertStaff } = yield* Books;
  const [restore] = yield* readTime(sql`SELECT min(taken_at) AS at FROM pakshi_restores
    WHERE restored_at > coalesce((SELECT until FROM payments_compared
        WHERE provider = ${takenByHand}), 0)
      AND EXISTS (SELECT 1 FROM payments_attempts WHERE provider = ${takenByHand})`);
  if (restore?.at == null) return;
  yield* alertStaff("compare:by_hand", {}, { _tag: "compare_own_money", since: restore.at });
  yield* sql`INSERT INTO payments_compared (provider, account, until)
    VALUES (${takenByHand}, '', ${yield* Clock.currentTimeMillis})
    ON CONFLICT (provider, account) DO UPDATE SET until = excluded.until`;
}).pipe(transaction);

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

const readUntil = rowsOf(
  Schema.Struct({ until: Schema.Int, pendingSince: Schema.NullOr(Schema.Int) }),
);
const readTime = rowsOf(Schema.Struct({ at: Schema.NullOr(Schema.Int) }));

/** `false` if there is more to do. Another run does it soon. */
const compare = Effect.fnUntraced(function* (name: string) {
  const provider = yield* (yield* Providers).get(name);
  const { sql, attempts, refunds, alertStaff } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { account } = provider;
  const [last] =
    yield* readUntil(sql`SELECT until, pending_since AS pendingSince FROM payments_compared
    WHERE provider = ${name} AND account = ${account}`);
  const [restore] = yield* readTime(sql`SELECT min(taken_at) AS at
    FROM pakshi_restores WHERE restored_at > ${last?.until ?? 0}`);
  if (restore?.at != null) {
    // An older database has lost the secret that the provider signs its notices with.
    yield* connectProvider(name).pipe(
      Effect.catchTag(["ProviderRefused", "ProviderUnclear"], (error) =>
        log.warning("A provider may not send its notices", error),
      ),
    );
  }
  let pendingSince: number | null = null;
  if (provider.history) {
    // The first comparison can fail, so the next one begins with the first payment.
    const [first] = yield* readTime(sql`SELECT min(created_at) AS at
      FROM payments_attempts WHERE provider = ${name} AND account = ${account}`);
    const since = last?.until ?? restore?.at ?? first?.at ?? now;
    // An unknown debit has no attempt to poll. Keep it in history even after the restore is complete.
    const from = Math.min(since - overlap, last?.pendingSince ?? Infinity);
    const { paid, takenBack } = yield* provider.history(new Date(from));
    const found = yield* findPaid(name, provider, paid, takenBack);
    if (!found) {
      yield* compareSoon;
      return false;
    }
    pendingSince = found.pendingSince;
    yield* followUnknown(name, provider, takenBack);
    // A bank can decide long after the dispute began, when the history no longer has it.
    const changed = yield* attempts.find(sql`provider = ${name} AND account = ${account} AND (
      ${isOneOf(sql, "reference", takenBack)}
      OR id IN (SELECT attempt_id FROM payments_refunds
        WHERE kind = 'dispute' AND (cause ->> 'decided' IS NULL
          OR cause ->> 'decided' = 'won' AND created_at > ${now - appealsWithin})))`);
    for (const attempt of changed.slice(0, mostAtOnce)) yield* checkTakenBack(attempt);
    // The clock sends these together. Each one by itself would be a question more.
    for (const { id } of changed.slice(mostAtOnce)) yield* doAt(takenBackJob, id, now + 1);
  } else if (restore?.at != null)
    yield* alertStaff(
      `compare:${name}`,
      {},
      { _tag: "compare_by_hand", provider: provider.name, since: restore.at },
    );
  // Provider histories omit returned refunds. Start their checks once per restore,
  // so a comparison that keeps failing cannot restart the retry budget.
  yield* transaction(
    Effect.gen(function* () {
      if (restore?.at != null && provider.refunds)
        yield* refunds.updateAll(
          sql`kind IN ('asked', 'undelivered') AND state = 'done' AND counts_at IS NOT NULL
            AND done_at > ${restore.at - returnedWithin} AND attempt_id IN (
              SELECT id FROM payments_attempts WHERE provider = ${name} AND account = ${account})`,
          verifyReturnNow(now),
        );
      yield* sql`INSERT INTO payments_compared (provider, account, until, pending_since)
        VALUES (${name}, ${account}, ${now}, ${pendingSince})
        ON CONFLICT (provider, account) DO UPDATE SET
          until = excluded.until, pending_since = excluded.pending_since`;
    }),
  );
  return true;
});

/**
 * One payment that breaks doesn't stop the comparison of the others. Its own job goes on with it, and
 * staff hear of it. A provider that doesn't answer stops all of them, because the time to compare from
 * has to stay then.
 */
const apart = <A, E, R>(id: string, job: typeof settleJob, work: Effect.Effect<A, E, R>) => {
  const about = `broken:${id}`;
  const goOn = Effect.fnUntraced(function* <Failure>(cause: Cause.Cause<Failure>) {
    const unavailable = cause.reasons.some(
      (reason) =>
        Cause.isFailReason(reason) &&
        Schema.is(ProviderUnclear)(reason.error) &&
        !(reason.error instanceof RefundCurrencyMismatch),
    );
    if (unavailable || Cause.hasInterrupts(cause)) return yield* Effect.failCause(cause);
    const { attempts, alertStaff } = yield* Books;
    yield* log.error("A payment couldn't be compared", cause);
    const attempt = yield* attempts.one(id);
    if (!attempt) return;
    const payment = attempt.paymentId;
    const provider = yield* providerTitle(attempt.provider);
    yield* alertStaff(about, { payment }, { _tag: "not_compared", provider });
    yield* doAt(job, id, (yield* Clock.currentTimeMillis) + hour);
  });
  return work.pipe(
    Effect.andThen(Effect.flatMap(Books, ({ solved }) => solved(about))),
    Effect.asVoid,
    Effect.catchCause(goOn),
  );
};

const checkTakenBack = (attempt: Attempt) =>
  apart(attempt.id, takenBackJob, compareTakenBack(attempt));

/** Settles what was paid without Pakshi knowing. `false` if more was forgotten than fits into one run. */
const findPaid = Effect.fnUntraced(function* (
  name: string,
  provider: PaymentProvider,
  paid: History["paid"],
  takenBack: History["takenBack"],
) {
  const { sql, attempts } = yield* Books;
  const { isOurs } = yield* names;
  let left = paid.filter(({ id }) => isOurs(id));
  let room = mostAtOnce;
  // A plan can have renewed several times since the backup, each time with a name of its own.
  for (;;) {
    const known = new Map(
      (yield* attempts.find(
        isOneOf(
          sql,
          "id",
          left.map(({ id }) => id),
        ),
      )).map((attempt) => [attempt.id, attempt]),
    );
    const lost = left.filter(({ id }) => !known.has(id));
    const meanings = lost.length ? yield* namesOfWhatIsOpen : new Map<string, Meaning>();
    const recovered = new Set<string>();
    for (const one of lost) {
      const meaning = meanings.get(one.id);
      if (!meaning) continue;
      if (room === 0) return false;
      const outcome = yield* writeDownAgain(name, provider, one, meaning);
      if (outcome === "changed") return false;
      if (outcome === "unverified") continue;
      recovered.add(one.id);
      room--;
      yield* apart(one.id, settleJob, settle(one.id));
    }
    yield* lookAtUnpaid([...known.values()], room);
    left = lost.filter(({ id }) => !recovered.has(id));
    if (!recovered.size)
      return yield* reportUnknown(name, provider, left, takenBack, room, meanings);
  }
});

/**
 * These counted as unpaid, and the provider knows better. The clock takes those that find no `room`,
 * because some never change, and they mustn't hold up a comparison.
 */
const lookAtUnpaid = Effect.fnUntraced(function* (known: readonly Attempt[], room: number) {
  // The clock asks about what is on its way in any case.
  const unpaid = known.filter(({ state }) => state !== "paid" && state !== "processing");
  yield* transaction(expectMoney(unpaid.map(({ id }) => id)));
  const now = yield* Clock.currentTimeMillis;
  for (const { id } of unpaid.slice(room)) yield* doAt(settleJob, id, now + 1);
  for (const { id } of unpaid.slice(0, room)) yield* apart(id, settleJob, settle(id));
});

/** Those that Pakshi gave up are looked at again. */
const expectMoney = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql, attempts } = yield* Books;
  yield* attempts.updateAll(sql`${isOneOf(sql, "id", ids)} AND state = 'failed'`, {
    state: "late",
    lookAt: yield* Clock.currentTimeMillis,
  });
});

/** What a name that isn't in the database would be for. */
interface Meaning {
  readonly about: "checkout" | "charge";
  /** The ID of the payment. */
  readonly payment: string;
  readonly terms: string;
  /** The subscription whose next period it pays for, if nobody was asked for that yet. */
  readonly plan: string | null;
  readonly number: number;
}

const readOffers = rowsOf(Schema.Struct({ id: Schema.String, terms: Schema.String }));
const readTries = rowsOf(
  Schema.Struct({
    payment: Schema.String,
    kind: Schema.Literals(["checkout", "charge"]),
    count: Schema.Int,
  }),
);

/** Works out the names of all payments that could have been made since a backup. */
const namesOfWhatIsOpen = Effect.gen(function* () {
  const { sql, subscriptions } = yield* Books;
  const all = yield* names;
  const open = yield* readOffers(sql`SELECT id, terms FROM payments
    WHERE state IN ('open', 'waiting', 'processing')`);
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting')
    AND next_payment IS NULL`);
  const tries = yield* readTries(sql`SELECT payment_id AS payment, kind, count(*) AS count
    FROM payments_attempts WHERE kind IN ('checkout', 'charge')
      AND payment_id IN (SELECT id FROM payments WHERE state IN ('open', 'waiting', 'processing'))
    GROUP BY payment_id, kind`);
  const known = new Map(tries.map(({ payment, kind, count }) => [`${kind} ${payment}`, count]));
  const candidates = [
    ...open.map(({ id, terms }) => ({ payment: id, terms, plan: null })),
    ...(yield* Effect.forEach(plans, (one) =>
      Effect.map(nextPaymentId(all, one), (payment) => ({ payment, terms: payment, plan: one.id })),
    )),
  ];
  const meanings = new Map<string, Meaning>();
  for (const candidate of candidates)
    for (const { name, ...one } of yield* all.triesOf(
      candidate.terms,
      // A try gets the number of those before it.
      (about) => known.get(`${about} ${candidate.payment}`) ?? 0,
    ))
      meanings.set(name, { ...candidate, ...one });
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
  { id, reference, email, payment: theirs, quotedAt }: HistoryPayment,
  meaning: Meaning,
) {
  const { subscriptions, attempts, note, alertOnce } = yield* Books;
  const { about, number } = meaning;
  const { payment: found, isNew, renews } = yield* readMeaning(meaning);
  if (found.terms !== meaning.terms) return "changed" as const;
  const { accountId, guest, language } = found;
  // Only the bank knows who paid. A browser of its own says that the business didn't write the address.
  const browser = guest ?? (found.subscriptionId === null ? crypto.randomUUID() : null);
  const payer =
    about === "charge"
      ? null
      : {
          accountId,
          guest: accountId === null ? browser : null,
          email,
          name: null,
          place: null,
          billing: found.billing,
          language,
        };
  const payment = asPaidBy(found, payer);
  const now = yield* Clock.currentTimeMillis;
  let deal = payment.deal;
  if (payment.every !== null && payment.subscriptionId === null) {
    // The buyer can pay later. Only the quote time determines the credit for unused time.
    if (quotedAt === undefined || quotedAt < payment.createdAt || quotedAt > now)
      return "unverified" as const;
    const shown = yield* offerFor(payment, quotedAt);
    if (shown.kind !== "offer") return "unverified" as const;
    deal = shown.offer.deal;
  }
  const amount = {
    minorUnits: deal?.waits && payment.subscriptionId === null ? 0 : (deal?.due ?? payment.amount),
    currency: payment.currency,
  };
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
          ...(quotedAt !== undefined && { quotedAt }),
          keepsCard: payment.every !== null && !(one && isLastPart(one)),
          language: payment.language,
        });
  if (renews || payment.state === "waiting")
    yield* requestPayment({ payment, isNew }, "processing");
  if (renews) yield* subscriptions.update(renews.id, { nextPayment: payment.id });
  yield* attempts.insert(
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
      asked,
      terms: payment.terms,
      deal,
      payer,
      // Not "asked", so that nobody asks for this charge a second time.
      state: "processing",
      theirs: reference,
      lookAt: now,
      createdAt: now,
    }),
  );
  yield* note(
    { payment: payment.id, subscription: payment.subscriptionId },
    { _tag: "found", provider: provider.name },
  );
  // What it opens finds its account by the address once the money is settled. A record doesn't.
  const lacksOwner =
    payment.accountId === null && (yield* needsAccount({ ...saleOf(payment), opens: null }));
  if (lacksOwner || (payment.accountId === null && payment.buyerEmail === null))
    yield* alertOnce(
      `buyer:${payment.id}`,
      { payment: payment.id },
      {
        _tag: "buyer_unknown",
        provider: provider.name,
        reference: theirs ?? reference ?? id,
        plan: payment.every !== null,
        email: payment.buyerEmail,
      },
    );
  return "recovered" as const;
}, transaction);

const readAbout = rowsOf(Schema.Struct({ about: Schema.String }));

/**
 * Nobody can know what this was for. It may have been another plan, so nothing is charged to these
 * buyers any more without their approval. `false` if there is no room for all of them.
 */
const reportUnknown = Effect.fnUntraced(function* (
  name: string,
  provider: PaymentProvider,
  paid: History["paid"],
  takenBack: History["takenBack"],
  room: number,
  meanings: ReadonlyMap<string, Meaning>,
) {
  const { sql } = yield* Books;
  const told = new Set(
    (yield* readAbout(
      sql`SELECT about FROM payments_attention WHERE ${isOneOf(
        sql,
        "about",
        paid.map(({ id }) => aboutUnknown(id)),
      )}`,
    )).map(({ about }) => about),
  );
  const news: Collected[] = [];
  let pendingSince: number | null = null;
  for (const one of paid) {
    if (told.has(aboutUnknown(one.id))) continue;
    if ("pendingSince" in one) pendingSince = Math.min(pendingSince ?? Infinity, one.pendingSince);
    // A lost card setup moved no money and cannot invalidate a later buyer approval.
    else if (one.amount.minorUnits > 0) news.push(one);
  }
  for (const one of news.slice(0, room)) {
    const { payment } = one;
    const isTouched = payment !== null && takenBack.includes(payment);
    yield* tellOfUnknown(
      name,
      provider,
      one,
      isTouched ? yield* goneOf(provider, payment, one.amount.currency) : intact,
      meanings.get(one.id)?.payment ?? null,
    );
  }
  return news.length <= room ? { pendingSince } : false;
});

const intact = { back: 0, isDisputed: false };

/** What the owner doesn't have any more of a payment. A bank can still decide a dispute for them. */
const goneOf = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  payment: string,
  currency: string,
) {
  const all = yield* readTakenBack(provider, payment, currency).pipe(
    Effect.catchIf(
      (error): boolean => error instanceof RefundCurrencyMismatch,
      () => Effect.succeed(null),
    ),
  );
  if (all === null) return null;
  const isOpen = ({ why, decided }: TakenBack) => why === "dispute" && decided === null;
  return { back: goneIn(all.filter((one) => !isOpen(one))), isDisputed: all.some(isOpen) };
});
type UnknownMoney = Extract<Alert, { readonly _tag: "unknown_money" }>;
type Gone = Effect.Success<ReturnType<typeof goneOf>>;

const saveUnknown = Effect.fnUntraced(function* (
  gone: Gone,
  known: UnknownMoney,
  payment: string | null = null,
) {
  const { alertStaff, solved } = yield* Books;
  const about = aboutUnknown(known.reference);
  if (gone === null) {
    const currencyMismatchAt = yield* Clock.currentTimeMillis;
    yield* alertStaff(about, { payment }, { ...known, currencyMismatchAt });
    return;
  }
  const { back, isDisputed } = gone;
  const { amount } = known;
  yield* alertStaff(
    about,
    { payment },
    {
      ...Struct.omit(known, ["back", "isDisputed", "currencyMismatchAt"]),
      ...(back > 0 && { back: { ...amount, minorUnits: back } }),
      ...(isDisputed && { isDisputed }),
    },
  );
  // Nobody has to do anything about it, and the next comparison mustn't ask again.
  if (back >= amount.minorUnits) yield* solved(about);
});

const readUnknown = rowsOf(Schema.Struct({ alert: Schema.fromJsonString(Alert) }));

/** More can have gone back of money that staff still see as unknown, such as by their own hand. */
const followUnknown = Effect.fnUntraced(function* (
  name: string,
  provider: PaymentProvider,
  takenBack: History["takenBack"],
) {
  const { sql } = yield* Books;
  const open = yield* readUnknown(sql`SELECT alert FROM payments_attention
    WHERE solved_at IS NULL AND alert ->> '_tag' = 'unknown_money'
      AND alert -> 'at' ->> 'provider' = ${name}
      AND alert -> 'at' ->> 'account' = ${provider.account}
      AND (alert ->> 'isDisputed' = 1 OR alert ->> 'currencyMismatchAt' IS NOT NULL
        OR alert -> 'at' ->> 'payment'
        IN (SELECT value FROM json_each(${JSON.stringify(takenBack)})))
    ORDER BY alert ->> 'currencyMismatchAt' NULLS FIRST, at, about`);
  for (const [index, { alert }] of open.entries()) {
    if (alert._tag !== "unknown_money") continue;
    // History can advance past this refund while the oldest disputes stay open.
    if (index >= mostAtOnce) yield* doAt(takenBackJob, alert.reference);
    else yield* checkUnknown(provider, alert);
  }
});

const checkUnknown = Effect.fnUntraced(function* (provider: PaymentProvider, alert: UnknownMoney) {
  if (alert.at?.account !== provider.account) return;
  const gone = yield* goneOf(provider, alert.at.payment, alert.amount.currency);
  const { sql } = yield* Books;
  yield* transaction(
    Effect.gen(function* () {
      // The attempt may have been recovered while the provider answered.
      const [open] = yield* sql`SELECT 1 FROM payments_attention
        WHERE about = ${aboutUnknown(alert.reference)} AND solved_at IS NULL`;
      if (open) yield* saveUnknown(gone, alert);
    }),
  );
});

export const lookAtTakenBack = Effect.fnUntraced(function* (id: string) {
  const { attempts, sql } = yield* Books;
  const attempt = yield* attempts.one(id);
  if (attempt) return yield* checkTakenBack(attempt);
  const [open] = yield* readUnknown(sql`SELECT alert FROM payments_attention
    WHERE about = ${aboutUnknown(id)} AND solved_at IS NULL`);
  const alert = open?.alert;
  if (alert?._tag !== "unknown_money" || !alert.at) return;
  const provider = yield* (yield* Providers).get(alert.at.provider);
  yield* checkUnknown(provider, alert);
});

const tellOfUnknown = Effect.fnUntraced(function* (
  name: string,
  provider: PaymentProvider,
  { id, amount, email, payment }: Collected,
  gone: Gone,
  paymentId: string | null,
) {
  const { sql, subscriptions, note } = yield* Books;
  const plans = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND renews = 1
    AND needs_buyer = 0 AND lower(buyer_email) = ${email?.toLowerCase() ?? null}`);
  for (const one of plans) {
    yield* saveSubscription(one.id, { needsBuyer: true });
    yield* note({ subscription: one.id }, { _tag: "needs_buyer" });
  }
  yield* saveUnknown(
    gone,
    {
      _tag: "unknown_money",
      amount,
      provider: provider.name,
      email,
      reference: id,
      ...(payment !== null && { at: { provider: name, account: provider.account, payment } }),
    },
    paymentId,
  );
}, transaction);
