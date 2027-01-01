import { placeForm } from "@repo/addresses/world";
import { records } from "@repo/data/contract";
import type { Said } from "@repo/definition/texts";
import { dayOf, isDay } from "@repo/definition/time";
import { isEmailAddress } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { ask, Call, rowsOf, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { conflictsWithOrder, orderOnHold, requireSinglePayment } from "../books/order.ts";
import { newAttempt, type Payment, recordFor } from "../books/rows.ts";
import { uncountedOf } from "../books/uncounted.ts";
import type { money } from "../contract/staff.ts";
import { doAt, remindJob } from "../jobs.ts";
import { offerFor } from "../page/offer.ts";
import { invoiceQuestions, lastPlace, readTyped } from "../page/place.ts";
import { Amount } from "../provider/values.ts";
import { providerTitle } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { askFirst } from "../refunding/ask-first.ts";
import { readFacts } from "../refunding/facts.ts";
import { undoRecord } from "../refunding/mistake.ts";
import { checkLeft, closeUnpaid, leftOf } from "../refunding/refund.ts";
import { takenByHand, wayOf } from "../rules/by-hand.ts";
import { unusable } from "../sentences.ts";
import { deliver } from "../settling/arrive.ts";
import { settle } from "../settling/settle.ts";
import { asPaidBy, isSamePerson } from "../settling/whose.ts";
import { siteTimeZone } from "../site.ts";
import { readDue } from "../starting/due.ts";
import { closePages } from "../starting/hold.ts";
import { startBill } from "../starting/start.ts";
import { forStaff } from "../texts/staff/index.ts";
import { paymentLines, staffName } from "./lines.ts";
import { paymentOf } from "./payments.ts";

const { said } = forStaff;
const refuse = (says: Said) => staffRefusal("condition", says);

/**
 * A payment with whoever brought staff the money. If one person has agreed on the page and nobody else,
 * it is them. With two, nobody can know.
 */
const broughtFor = Effect.fnUntraced(function* (id: string) {
  const payment = yield* paymentOf(id);
  const { sql, attempts } = yield* Books;
  const agreed = yield* attempts.find(
    sql`payment_id = ${id} AND terms = ${payment.terms} AND payer IS NOT NULL`,
  );
  const payer = agreed.at(-1)?.payer;
  const isAlone = payer && agreed.every((one) => isSamePerson(one.payer, payer));
  return isAlone && payment.state === "open" && Equal.equals(payer.billing, payment.billing)
    ? asPaidBy(payment, payer)
    : payment;
});

/** The attempt with which staff wrote this payment down, if they did. */
const recordOf = Effect.fnUntraced(function* ({ state, paidBy }: Payment) {
  const attempt = state === "paid" ? yield* (yield* Books).attempts.one(paidBy) : null;
  return attempt && wayOf(attempt) ? attempt : null;
});

const checkOpen = ({ state }: Payment) => {
  if (state === "open") return Effect.void;
  return refuse(said(state === "closed" ? "record.over" : "record.paid"));
};

/** The buyer would have paid it twice. */
const checkNotArrived = Effect.fnUntraced(function* (id: string) {
  if ((yield* uncountedOf([id])).has(id)) return yield* refuse(said("record.uncounted"));
});

const readWrong = rowsOf(
  Schema.Struct({
    alert: Schema.fromJsonString(Schema.Struct({ provider: Schema.String, has: Amount })),
  }),
);

/** The provider has other money for this than was asked for, and that has to go back first. */
const checkNoWrongAmount = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const [wrong] = yield* readWrong(sql`SELECT alert FROM payments_attention
    WHERE payment_id = ${id} AND solved_at IS NULL AND alert ->> '_tag' = 'wrong_amount'`);
  if (wrong) return yield* refuse(said("record.wrongAmount", wrong.alert));
});

/** The first payment of a plan also says what happens to an older one, and only its buyer can. */
const dealFor = Effect.fnUntraced(function* (payment: Payment, now: number) {
  if (payment.every === null) return null;
  // Every later payment needs an address to ask at, and the payment page asks for one.
  if (payment.buyerEmail === null) return yield* refuse(said("record.needsBuyer"));
  const shown = yield* offerFor(payment, now).pipe(
    Effect.catchTag("ProviderUnclear", () => refuse(said("record.needsBuyer"))),
  );
  if (shown.kind !== "offer" || !shown.offer.deal) return yield* refuse(said("record.needsBuyer"));
  const { deal, beside, due } = shown.offer;
  if (deal.waits || deal.stops.length || beside.length || due !== payment.amount)
    return yield* refuse(said("record.needsBuyer"));
  return deal;
});

/** The provider that was asked for this and doesn't answer. */
const unsureAt = Effect.fnUntraced(function* (id: string) {
  const { sql, attempts, payable } = yield* Books;
  const last = (yield* attempts.find(
    sql`payment_id = ${id} AND ${payable} AND silent_since IS NOT NULL`,
  )).at(-1);
  return last ? yield* providerTitle(last.provider) : null;
});

/** Asks the provider now about everything that can still bring money. */
export const lookAgain = Effect.fnUntraced(function* ({
  payment: id,
}: InputOf<typeof money, "look_again">) {
  yield* paymentOf(id);
  const { sql, attempts, watched } = yield* Books;
  for (const attempt of yield* attempts.find(sql`payment_id = ${id} AND ${watched}`))
    yield* settle(attempt.id);
});

/** What nobody has said about the buyer yet, although the tax or the invoice needs it. */
export const prepareRecord = Effect.fnUntraced(function* ({
  payment: id,
}: InputOf<typeof money, "prepare_record">) {
  const payment = yield* broughtFor(id);
  const { missing } = yield* invoiceQuestions(payment);
  const form = missing && placeForm(missing.country, yield* staffReader);
  const [line] = yield* paymentLines([payment]);
  return {
    missing: missing && {
      ...missing,
      regions: (form?.regions ?? []).map(({ code, name }) => ({ code, name })),
    },
    place: payment.buyerPlace ?? (yield* lastPlace(payment)),
    unsureAt: line?.isUnsure ? yield* unsureAt(id) : null,
  };
});

const whoPaid = Effect.fnUntraced(function* (
  payment: Payment,
  given: InputOf<typeof money, "record">["buyer"],
) {
  const { buyerName, buyerPlace } = payment;
  const { missing } = yield* invoiceQuestions(payment);
  if (!missing) return { buyerName, buyerPlace };
  if (!given) return yield* staffRefusal("invalid", said("record.asksBuyer"));
  const { name, place, withheld } = given;
  const typed = { ...place, name, withheld };
  const read = readTyped(missing, typed, payment, yield* staffReader);
  const [wrong] = Object.entries(read.mistakes);
  if (wrong) {
    const field = wrong[0] === "name" ? "name" : "place";
    return yield* staffRefusal("invalid", said(`record.no_${field}`), { fields: [field] });
  }
  return { buyerName: read.name, buyerPlace: read.place };
});

/** The time of a day that staff chose: now if it is today, and noon if it is over. */
const momentOf = Effect.fnUntraced(function* (day: string) {
  const now = yield* Clock.currentTimeMillis;
  const timeZone = yield* siteTimeZone;
  const today = dayOf(now, timeZone);
  if (day === today) return now;
  if (!isDay(day) || day > today)
    return yield* staffRefusal("invalid", said("record.later"), { fields: ["day"] });
  const noon = Temporal.PlainDate.from(day).toZonedDateTime({ timeZone, plainTime: "12:00" });
  if (
    day < Temporal.PlainDate.from(today).subtract({ years: 1 }).toString() ||
    noon.toPlainDate().toString() !== day
  )
    return yield* staffRefusal("invalid", said("record.day"), { fields: ["day"] });
  return noon.epochMilliseconds;
});

/** Staff have the money themselves, so everything happens that happens when a provider has it. */
export const recordPayment = Effect.fnUntraced(function* ({
  payment: id,
  way,
  day,
  buyer,
  checked = false,
}: InputOf<typeof money, "record">) {
  const at = yield* momentOf(day);
  const isWritten = Effect.fnUntraced(function* (payment: Payment) {
    const attempt = yield* recordOf(payment);
    // They pressed it twice. A colleague who has another way in mind has other money.
    if (attempt && wayOf(attempt) === way && !payment.mistaken) return true;
    yield* checkOpen(payment);
    if (yield* orderOnHold(payment)) return yield* refuse(said("record.held"));
    if (payment.amount > 0 && (yield* conflictsWithOrder(payment, way, "starting")))
      return yield* refuse(said("record.test"));
    yield* checkNotArrived(id);
    return false;
  });
  const payment = yield* broughtFor(id);
  if (yield* isWritten(payment)) return;
  // Before the page of the bank closes, because the buyer may be about to pay there.
  yield* whoPaid(payment, buyer);
  yield* dealFor(payment, yield* Clock.currentTimeMillis);
  const outcome = yield* closePages(payment);
  if (outcome === "paid") return yield* refuse(said("record.paid"));
  // The buyer may have paid there, and would then have paid twice.
  const silent = outcome === "unknown" ? yield* unsureAt(id) : null;
  if (silent !== null && !checked)
    return yield* staffRefusal("invalid", said("record.unsure", { provider: silent }), {
      fields: ["checked"],
    });
  yield* transaction(
    Effect.gen(function* () {
      const { sql, attempts, payments, note } = yield* Books;
      const now = yield* Clock.currentTimeMillis;
      const found = yield* broughtFor(id);
      if (yield* isWritten(found)) return;
      // Not before the pages close, because that also finds out whether it went back.
      yield* checkNoWrongAmount(id);
      const who = yield* whoPaid(found, buyer);
      const latest = { ...found, ...who };
      yield* payments.update(id, who);
      const deal = yield* dealFor(latest, now);
      const before = yield* attempts.find(sql`payment_id = ${id}`);
      const attempt = newAttempt({
        id: yield* nameFor("checkout", id, takenByHand, before.length),
        paymentId: id,
        subscriptionId: latest.subscriptionId,
        kind: "checkout",
        number: before.length,
        provider: takenByHand,
        account: way,
        amount: latest.amount,
        currency: latest.currency,
        asked: null,
        terms: latest.terms,
        deal,
        lookAt: now,
        createdAt: now,
      });
      yield* attempts.insert(attempt);
      const staff = yield* staffName;
      if (silent !== null)
        yield* note({ payment: id }, { _tag: "not_there", staff, provider: silent });
      yield* note({ payment: id }, { _tag: "recorded", staff, way });
      yield* deliver(latest, { attempt, at, reference: null, method: null }, deal).pipe(
        Effect.catchTag("NotAsAgreed", ({ because }) =>
          staffRefusal("condition", said("record.unusable", { why: unusable(because) })),
        ),
      );
    }),
  );
});

/** They pressed it twice, or a colleague was faster and chose the same. */
const sameOutcome = ({ instead }: Payment, outcome: "owed" | "cancel") => {
  const chosen = instead === null ? "cancel" : "owed";
  return chosen === outcome
    ? Effect.succeed({ instead })
    : refuse(said(`mistake.chosen_${chosen}`));
};

/** There never was any money. Staff say whether the buyer still has to pay. */
export const recordWasAMistake = Effect.fnUntraced(function* ({
  payment: id,
  left,
  reason,
  outcome,
  due: day,
}: InputOf<typeof money, "was_a_mistake">) {
  const payment = yield* paymentOf(id);
  if (!(yield* recordOf(payment))) return yield* refuse(said("mistake.notByHand"));
  if (payment.mistaken) return yield* sameOutcome(payment, outcome);
  yield* askFirst(yield* readFacts({ payment }));
  const due = yield* readDue(day);
  const staff = yield* staffName;
  const call = yield* Call;
  return yield* transaction(
    Effect.gen(function* () {
      const latest = yield* paymentOf(id);
      const attempt = yield* recordOf(latest);
      if (!attempt) return yield* refuse(said("mistake.notByHand"));
      if (latest.mistaken) return yield* sameOutcome(latest, outcome);
      const facts = yield* readFacts({ payment: latest });
      yield* checkLeft(leftOf(facts, id), left, latest.currency);
      const mistake = { payment: latest, attempt, staff, reason, outcome, due };
      return { instead: yield* undoRecord(mistake) };
    }),
  ).pipe(Effect.provideService(Call, { ...call, extension: payment.extension }));
});

export const askForMoney = Effect.fnUntraced(function* ({
  amount,
  language,
  due: day,
  sends,
  once,
  ...asked
}: InputOf<typeof money, "ask">) {
  const [minorUnits, currency] = amount.$money;
  const title = asked.title.trim();
  const buyer = { name: asked.buyer.name, email: asked.buyer.email?.trim() || null };
  const wrong = (field: string, why: Said) => staffRefusal("invalid", why, { fields: [field] });
  if (!title) return yield* wrong("title", said("ask.title"));
  if (minorUnits <= 0) return yield* wrong("amount", said("ask.amount"));
  if (sends && buyer.email === null) return yield* wrong("email", said("ask.email"));
  if (buyer.email !== null && !isEmailAddress(buyer.email))
    return yield* wrong("email", said("ask.wrongEmail"));
  const { dueOn, remindAt } = yield* readDue(day);
  const started = yield* startBill({
    bill: once,
    title,
    amount: { minorUnits, currency },
    buyer,
    language,
  });
  yield* transaction(
    Effect.gen(function* () {
      const { payments } = yield* Books;
      yield* payments.update(started.id, { dueOn, remindAt: sends ? remindAt : null });
      if (sends && remindAt !== null) yield* doAt(remindJob, started.id, remindAt);
      if (sends) yield* announce({ _tag: "asked" }, [started.id], { payment: started.id });
    }),
  );
  return started;
});

export const takeBillBack = Effect.fnUntraced(function* ({
  payment: id,
  cancels = false,
}: InputOf<typeof money, "take_bill_back">) {
  const payment = yield* paymentOf(id);
  if (payment.bill === null) return yield* refuse(said("bill.ofTheSite"));
  yield* requireSinglePayment(payment);
  if (payment.state === "closed") return;
  yield* checkOpen(payment);
  if ((yield* closePages(payment)) === "paid") return yield* refuse(said("record.paid"));
  const record = recordFor(payment);
  yield* transaction(
    Effect.gen(function* () {
      yield* closeUnpaid(id);
      if (cancels && record) yield* ask(records, "remove", { records: [record] });
    }),
  );
});
