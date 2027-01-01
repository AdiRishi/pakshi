import { Accounts } from "@repo/accounts";
import { write } from "@repo/definition/texts";
import { minute } from "@repo/definition/time";
import { isEmailAddress } from "@repo/definition/values";
import { billingIn, billingReview, checkBilling, companyIn } from "@repo/invoices/checkout";
import { Call, Database } from "@repo/module/runtime";
import { goOn, html, leave, type NewCookie, show, type Visit, textIn } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import { orderOnHold } from "../books/order.ts";
import type { Payer, Payment } from "../books/rows.ts";
import { uncountedOf } from "../books/uncounted.ts";
import { Providers } from "../providers.ts";
import { cancelRenewal } from "../renewing/cancel.ts";
import { checkoutOf } from "../settling/asked.ts";
import { settle, type Outcome } from "../settling/settle.ts";
import { asPaidBy, isSamePerson, sameCheckoutBuyer } from "../settling/whose.ts";
import { siteAddress } from "../site.ts";
import { payUrl, returnUrl } from "../starting/addresses.ts";
import { needsAccount, needsSignIn } from "../starting/buyer.ts";
import { currentPerson } from "../starting/people.ts";
import { saleOf } from "../starting/sale.ts";
import { forVisitors } from "../texts/index.ts";
import { confirm, isNoLongerKept } from "./confirm.ts";
import { showEntrance } from "./entrance.ts";
import {
  cameFrom,
  instalmentsFor,
  message,
  readerIn,
  reservationFor,
  signInFor,
  toReturn,
  writingFor,
} from "./look.ts";
import { showOffer, type Tried } from "./offer-page.ts";
import { needsOwner, offerFor, textOf } from "./offer.ts";
import { invoiceQuestions, readTyped } from "./place.ts";

const oneYear = 365 * 24 * 60 * 60;
/** After this long, the waiting page says that it can take a while. */
const patience = minute;

const findPayment = Effect.fnUntraced(function* (visit: Visit) {
  if (!(yield* Database).hasModule("payments")) return null;
  const { sql, payments } = yield* Books;
  const [payment] = yield* payments.find(sql`secret = ${visit.params["secret"] ?? ""}`);
  return payment ?? null;
});

/** With the page in the language of what is paid. */
const openPage = Effect.fnUntraced(function* (asked: Visit) {
  const payment = yield* findPayment(asked);
  // Nobody knew what the buyer reads, so their browser says it.
  if (!payment || payment.followsBrowser) return { payment, visit: asked };
  const language = yield* readerIn(payment.language, asked.language);
  return { payment, visit: { ...asked, language } };
});

const nowhere = Effect.fnUntraced(function* (visit: Visit) {
  const { say } = yield* writingFor(visit);
  return yield* message(visit, say("missing"), say("missingWhy"), { status: 404 });
});

/** Whether the buyer is here, in the browser or with the account that this payment belongs to. */
const isTheirBrowser = Effect.fnUntraced(function* (payment: Payment) {
  const person = yield* currentPerson;
  const guest = (yield* Call).visitor?.guest ?? null;
  const isKnown = person !== null || guest !== null;
  return isKnown && isSamePerson(payment, { accountId: person?.id ?? null, guest });
});

const checkPath = ({ secret }: Payment) => `/pakshi/pay/${secret}/back`;

const onHold = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  const { say } = yield* writingFor(visit);
  const status =
    payment.state === "processing" ? checkPath(payment) : `/pakshi/pay/${payment.secret}`;
  const more = html`<p>
    <a class="button second" href="${status}">${say("checkOrder")}</a>
  </p>`;
  return yield* message(visit, say("onHold"), say("onHoldWhy"), { more });
});

/** Check the provider outcome first. An unanswered charge can outlive a reservation. */
const blockedOffer = Effect.fnUntraced(function* (visit: Visit, payment: Payment, now: number) {
  if (yield* orderOnHold(payment)) return yield* onHold(visit, payment);
  if (!isNoLongerKept(payment, now)) return null;
  if (!(yield* reservationFor(payment))) return yield* leave(visit, yield* cameFrom(payment));
  const { say } = yield* writingFor(visit);
  const more = html`<p><a class="button second" href="/" target="_top">${say("goneBack")}</a></p>`;
  return yield* message(visit, say("expired"), say("expiredWhy"), { more });
});

/** What the page says instead when nobody can pay this any more. */
const instead = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  const { say, money } = yield* writingFor(visit);
  const owed = yield* (yield* Books).payments.one(payment.instead);
  if (owed) return yield* goOn(visit, yield* payUrl(owed));
  if (payment.state !== "closed" && !payment.mistaken) {
    if (payment.goods === null || (yield* isTheirBrowser(payment)))
      return yield* toReturn(visit, payment);
    if (payment.cancelledAt !== null) return yield* message(visit, say("closed"), say("closedWhy"));
    if (yield* orderOnHold(payment)) return yield* onHold(visit, payment);
    // The page of an order says where its buyer lives, and anybody can have the link for paying it.
    const more = html`${payment.state === "processing" && html`<p><a class="button second" href="${checkPath(payment)}">${say("checkOrder")}</a></p>`}
      <p>
        <a class="button second" href="/" target="_top">${say("goneBack")}</a>
      </p>`;
    const terms = yield* instalmentsFor(payment);
    if (terms && terms.due > 0 && payment.state === "paid") {
      const amount = (value: number) => money(value, payment.currency);
      return yield* show(visit, {
        title: say("arrived"),
        body: html`<p class="lead">${payment.title}</p>
          <dl class="sums">
            <div>
              <dt>${say("orderTotal")}</dt>
              <dd>${amount(terms.total)}</dd>
            </div>
            <div>
              <dt>${say(terms.paid === terms.deposit ? "depositReceived" : "orderPaid")}</dt>
              <dd>${amount(terms.paid)}</dd>
            </div>
            <div class="total">
              <dt>${say("balanceLeft")}</dt>
              <dd>${amount(terms.due)}</dd>
            </div>
          </dl>
          <p class="notice">${say(terms.checking ? "waitForBank" : "balanceByEmail")}</p>
          ${more}`,
      });
    }
    return payment.state === "processing"
      ? yield* message(visit, say("onItsWay"), say("onItsWayWhy"), { more })
      : yield* message(visit, say("arrived"), say("orderPaidWhy"), { more });
  }
  const back = html`<p>
    <a class="button second" href="${(yield* cameFrom(payment)).href}" target="_top"
      >${say("goneBack")}</a
    >
  </p>`;
  return yield* message(visit, say("closed"), say("closedWhy"), { more: back });
});

/** What the page says instead while the money for an open payment is there already. */
const isArrived = Effect.fnUntraced(function* ({ id, state }: Payment) {
  return state === "open" && (yield* uncountedOf([id])).has(id);
});
const isUnsettled = Effect.fnUntraced(function* ({ id, state }: Payment) {
  return state === "open" && (yield* mayBePaid([id])).has(id);
});

/** The checkout can resume an uncertain payment only by checking its status. */
export const checkingPayment = Effect.fnUntraced(function* (id: string) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment || !(yield* isUnsettled(payment))) return null;
  return new URL(checkPath(payment), yield* siteAddress);
});

/**
 * For whoever wants to pay now. If they may have paid already, the provider is asked again first,
 * because its last answer can be hours old.
 */
const openToPay = Effect.fnUntraced(function* (asked: Visit) {
  const { payment, visit } = yield* openPage(asked);
  if (!payment || !(yield* isUnsettled(payment))) return { payment, visit };
  return { payment: (yield* look(payment)).latest, visit };
});
const backTo = (visit: Visit, payment: Payment) => goOn(visit, checkPath(payment));

/** Only one account can go on. Somebody who is in with another one learns that, and nothing more. */
const askToSignIn = Effect.fnUntraced(function* (
  visit: Visit,
  payment: Payment,
  isSignedIn: boolean,
) {
  const signIn = yield* signInFor(visit, yield* payUrl(payment));
  if (!isSignedIn) return yield* goOn(visit, signIn);
  const { say } = yield* writingFor(visit);
  const more = html`<p><a class="button" href="${signIn}">${say("signIn")}</a></p>`;
  return yield* message(visit, say("other"), say("otherWhy"), { more, status: 403 });
});

/** Whether the owner of a plan can sign in, so that their card is kept. */
const ownerCanSignIn = Effect.fnUntraced(function* ({ accountId }: Payment) {
  const { accounts } = (yield* Call).release.definition;
  return accountId === null
    ? accounts?.join === "anyone"
    : yield* (yield* Accounts).canSignIn(accountId);
});

/** The payment as this visitor would pay it, with their account. */
const paidFromHere = Effect.fnUntraced(function* (payment: Payment, language: string) {
  const person = yield* currentPerson;
  const known = (yield* Call).visitor?.guest ?? null;
  const guest = person ? null : (known ?? crypto.randomUUID());
  const payer: Payer = {
    accountId: person?.id ?? null,
    guest,
    // Whoever started it here has given their address already.
    email: person ? person.email : payment.guest === guest ? payment.buyerEmail : null,
    name: null,
    place: null,
    billing: payment.billing,
    language,
  };
  const theirs = asPaidBy(payment, payer);
  // Somebody who pays for another person doesn't put their own name on the invoice.
  const name = person && theirs.accountId === person.id ? person.name : null;
  return {
    person,
    payer,
    theirs: { ...theirs, buyerName: theirs.buyerName ?? name },
    /** A browser that has nothing yet, so the page after the payment couldn't find it. */
    newGuest: guest === known ? null : guest,
  };
});

/**
 * The same for the page of the payment. It answers with a page if they can't
 * go on, because it needs an account and has none yet. Nothing is saved before they agree.
 */
const asBuyer = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  const { person, payer, theirs, newGuest } = yield* paidFromHere(payment, visit.language.tag);
  const { buyerEmail } = payment;
  if (person?.email === null) {
    const { say } = yield* writingFor(visit);
    return { page: yield* message(visit, say("email"), say("addEmail"), { status: 403 }) };
  }
  const isForThem =
    buyerEmail === null ||
    payment.accountId === person?.id ||
    (person && (yield* Call).release.definition.accounts?.join === "app"
      ? (yield* (yield* Accounts).findByEmail(buyerEmail, { proven: true })) === person.id
      : buyerEmail.toLowerCase() === person?.email?.toLowerCase());
  if (!(person && isForThem) && (yield* needsSignIn(payment)))
    return { page: yield* askToSignIn(visit, payment, person !== null) };
  const cookies: readonly NewCookie[] =
    newGuest === null ? [] : [{ kept: "guest", value: newGuest, seconds: oneYear }];
  return {
    payer,
    cookies,
    payment: theirs,
    /** What it opens goes to the account of somebody else, or of somebody who isn't signed in here. */
    goesToAnother: (yield* needsAccount(saleOf(payment))) && !isSamePerson(theirs, payer),
  };
});

export const showPayment = Effect.fnUntraced(function* (asked: Visit) {
  const { payment, visit } = yield* openToPay(asked);
  if (!payment) return yield* nowhere(visit);
  if (payment.state !== "open") return yield* instead(visit, payment);
  if (yield* isUnsettled(payment)) return yield* backTo(visit, payment);
  return yield* showLatest(visit, payment, {});
});

const showLatest = Effect.fnUntraced(function* (visit: Visit, payment: Payment, tried: Tried) {
  const now = yield* Clock.currentTimeMillis;
  const blocked = yield* blockedOffer(visit, payment, now);
  if (blocked) return blocked;
  const buyer = yield* asBuyer(visit, payment);
  if (buyer.page) return buyer.page;
  const shown = yield* offerFor(buyer.payment, now, buyer.payer);
  if (shown.kind === "offer" && needsOwner(shown.offer))
    return yield* askToSignIn(visit, payment, buyer.payer.accountId !== null);
  const mayBeTheirs =
    shown.kind === "offer" && shown.offer.isForAnother && buyer.payer.accountId === null;
  const signIn =
    mayBeTheirs && (yield* ownerCanSignIn(payment))
      ? yield* signInFor(visit, yield* payUrl(payment))
      : null;
  return yield* showOffer(visit, buyer.payment, shown, {
    // A name from their account is nothing that whoever has the link has to know.
    paysFor: payment.nameIsGiven ? payment.buyerName : null,
    ...tried,
    orderUrl:
      payment.goods !== null && payment.bill !== null && (yield* isTheirBrowser(payment))
        ? yield* returnUrl(payment.returnTo, payment)
        : null,
    signIn,
    goesToAnother: buyer.goesToAnother,
  });
});

export const answerPayment = Effect.fnUntraced(function* (asked: Visit, answers: FormData) {
  const { payment, visit } = yield* openToPay(asked);
  if (!payment) return yield* nowhere(visit);
  if (payment.state !== "open") return yield* instead(visit, payment);
  if (yield* isUnsettled(payment)) return yield* backTo(visit, payment);
  const blocked = yield* blockedOffer(visit, payment, yield* Clock.currentTimeMillis);
  if (blocked) return blocked;
  const buyer = yield* asBuyer(visit, payment);
  if (buyer.page) return buyer.page;
  const { say } = yield* writingFor(visit);
  const stops = answers.getAll("stop").filter(Predicate.isString);
  if (stops.length) return yield* stopOwned(visit, buyer, stops);

  const lookAgain = Effect.fnUntraced(function* (tried: Tried) {
    const latest = yield* findPayment(visit);
    if (!latest) return yield* nowhere(visit);
    if (latest.state !== "open") return yield* instead(visit, latest);
    return yield* showLatest(visit, latest, tried);
  });
  const partOf = (name: string) => textIn(answers, name).trim();
  const typed = answers.has("email") ? partOf("email") : null;
  const at = Number(partOf("at"));
  const place = {
    name: partOf("name"),
    country: partOf("country"),
    line1: partOf("line1"),
    line2: partOf("line2"),
    city: partOf("city"),
    region: partOf("region"),
    postcode: partOf("postcode"),
    withheld: answers.has("withheld"),
  };
  const mandateMethod = partOf("mandateMethod");
  const beside = textIn(answers, "beside");
  const { missing, companyCountry } = yield* invoiceQuestions(buyer.payment);
  const company =
    companyCountry === null
      ? null
      : companyIn(billingIn(answers) ?? null, companyCountry, visit.language);
  const again = { ...(typed !== null && { email: typed }), place, mandateMethod, beside, company };
  if (answers.has("looks")) return yield* lookAgain(again);
  if (answers.has("forCompany") && !company && !buyer.payment.billing)
    return yield* lookAgain({ ...again, trouble: say("changed") });
  const review = billingReview(answers, company?.billTo ?? null);
  if (review) return yield* lookAgain({ ...again, trouble: write(review, visit.language) });
  const checked = company && checkBilling(company.billing, company.billTo, visit.language);
  const { buyerName, buyerPlace } = buyer.payment;
  const said =
    missing && (missing.region || !company)
      ? readTyped(missing, place, buyer.payment, visit.language)
      : { name: buyerName, place: buyerPlace, mistakes: {} };
  const isEmailMissing = buyer.payment.buyerEmail === null && !isEmailAddress(typed ?? "");
  const isPlaceWrong = Object.keys(said.mistakes).length > 0;
  const billingMistakes = checked?.mistakes ?? {};
  if (isEmailMissing || isPlaceWrong || Object.keys(billingMistakes).length)
    return yield* lookAgain({
      ...again,
      ...(isEmailMissing && { emailError: say("emailWrong") }),
      placeMistakes: said.mistakes,
      billingMistakes,
    });

  const { payer, cookies } = buyer;
  const confirmed = yield* confirm(buyer.payment, {
    at: Number.isSafeInteger(at) ? at : 0,
    seen: textIn(answers, "seen"),
    mandateMethod,
    payer: {
      ...payer,
      email: buyer.payment.buyerEmail === null ? typed : payer.email,
      name: said.name,
      place: said.place,
      billing: checked?.buyer ?? payer.billing,
    },
    beside: beside === "stop" || beside === "keep" ? beside : null,
  });
  switch (confirmed.next) {
    case "provider":
      return yield* showEntrance(
        visit,
        `/pakshi/pay/${payment.secret}`,
        confirmed.entrance,
        cookies,
      );
    case "wait":
      return yield* goOn(visit, checkPath(payment), cookies);
    case "look_again":
      return yield* lookAgain({ trouble: say("changed"), ...again });
    case "missing":
      return yield* lookAgain({
        besideError: say("besideMissing"),
        ...again,
      });
    case "too_often":
      return yield* lookAgain({ trouble: say("tooOften"), ...again });
    case "try_later":
      return yield* lookAgain({ trouble: say("tryLater"), ...again });
    case "held":
      return yield* onHold(visit, payment);
    case "gone": {
      const more = html`<p>
        <a class="button" href="${(yield* cameFrom(payment)).href}" target="_top"
          >${say("goneBack")}</a
        >
      </p>`;
      return yield* message(visit, say("gone"), say("goneWhy"), { more });
    }
  }
});

/**
 * Asks the provider for its page, for the buyer of an order who has agreed to the amount on the page of
 * the shop. It gives the address where they go on, or `trouble` for that page if nobody can pay now.
 */
export const payAtOnce = Effect.fn("payments.payAtOnce")(function* ({
  id,
  amount,
}: {
  readonly id: string;
  readonly amount: number;
}) {
  const { payments } = yield* Books;
  const payment = yield* payments.one(id);
  if (!payment) return yield* Effect.die(new Error(`There is no payment ${id}.`));
  const { language } = payment;
  const { said } = forVisitors;
  const goTo = Effect.fnUntraced(function* (part: "go" | "back") {
    return { url: new URL(`/pakshi/pay/${payment.secret}/${part}`, yield* siteAddress).href };
  });
  if (payment.state !== "open") return yield* goTo("back");
  const { theirs, payer } = yield* paidFromHere(payment, language);
  const at = yield* Clock.currentTimeMillis;
  const shown = yield* offerFor(theirs, at, payer).pipe(
    Effect.catchTag("ProviderUnclear", () => Effect.succeed(null)),
  );
  if (!shown) return { trouble: said("tryLater") };
  // The same buyer can have changed the order in another tab.
  if (shown.kind !== "offer" || shown.offer.due !== amount) return { trouble: said("changed") };
  const seen = textOf(shown.offer);
  const { next } = yield* confirm(theirs, { at, seen, payer, beside: null });
  switch (next) {
    case "provider":
      return yield* goTo("go");
    case "wait":
      return yield* goTo("back");
    case "too_often":
      return { trouble: said("tooOften") };
    case "try_later":
      return { trouble: said("tryLater") };
    case "held":
      return { trouble: said("onHoldWhy") };
    case "look_again":
    case "missing":
    case "gone":
      return { trouble: said("changed") };
  }
});

/** The page of the provider that this buyer has agreed to use, as long as they can pay there. */
const openEntrance = Effect.fnUntraced(function* (payment: Payment, payer: Payer) {
  const { sql, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const [attempt] = yield* attempts.find(sql`payment_id = ${payment.id} AND state = 'open'`);
  if (!attempt || attempt.kind !== "checkout" || (attempt.expiresAt ?? 0) <= now) return null;
  if (attempt.terms !== payment.terms || !sameCheckoutBuyer(attempt.payer, payer)) return null;
  if (attempt.page) return attempt.page;
  // Pakshi doesn't keep a form that counts down. The provider gives the same one for the time that is left.
  const provider = yield* (yield* Providers).get(attempt.provider);
  if (attempt.account !== provider.account) return null;
  const again = yield* provider.open(checkoutOf(attempt)).pipe(Effect.option);
  return Option.isSome(again) && again.value.entrance.kind === "script"
    ? again.value.entrance
    : null;
});

/**
 * Leads on to the provider whoever has just agreed to pay there. It changes nothing, so anybody can open
 * the address. Everybody else gets the page that asks first.
 */
export const goToProvider = Effect.fnUntraced(function* (asked: Visit) {
  const { payment, visit } = yield* openPage(asked);
  if (!payment) return yield* nowhere(visit);
  const path = `/pakshi/pay/${payment.secret}`;
  if (payment.state === "open" && (yield* orderOnHold(payment)))
    return yield* onHold(visit, payment);
  const { payer } = yield* paidFromHere(payment, visit.language.tag);
  const entrance = payment.state === "open" ? yield* openEntrance(payment, payer) : null;
  return entrance ? yield* showEntrance(visit, path, entrance) : yield* goOn(visit, path);
});

/** They own what the new plan opens, so only the old ones have to stop. */
const stopOwned = Effect.fnUntraced(function* (
  visit: Visit,
  { payment, payer }: { readonly payment: Payment; readonly payer: Payer },
  stops: readonly string[],
) {
  const shown = yield* offerFor(payment, yield* Clock.currentTimeMillis, payer);
  const offered = shown.kind === "owned" ? shown.stops.map(({ id }) => id) : [];
  for (const id of stops.filter((one) => offered.includes(one))) yield* cancelRenewal(id);
  return yield* toReturn(visit, payment);
});

/** Looks at everything that this payment waits for. */
export const look = Effect.fnUntraced(function* (payment: Pick<Payment, "id">) {
  const { sql, payments, attempts, watched } = yield* Books;
  const waiting = yield* attempts.find(sql`payment_id = ${payment.id} AND ${watched}`);
  const outcomes: Outcome[] = [];
  for (const { id } of waiting) outcomes.push(yield* settle(id));
  const now = yield* Clock.currentTimeMillis;
  return {
    latest: yield* payments.one(payment.id),
    outcomes,
    waitsFor: now - (waiting.at(-1)?.createdAt ?? now),
  };
});

/** Whether nothing could be delivered for the money, so that all of it went back. */
const wentBackAtOnce = Effect.fnUntraced(function* ({ paidBy }: Payment) {
  const { sql, refunds } = yield* Books;
  return (yield* refunds.find(sql`attempt_id = ${paidBy} AND kind = 'undelivered'`)).length > 0;
});

/** Where the buyer comes back to, paid or not. It asks the provider, and believes nothing else. */
export const comeBack = Effect.fnUntraced(function* (asked: Visit) {
  const { payment, visit } = yield* openPage(asked);
  const { say } = yield* writingFor(visit);
  if (!payment) return yield* nowhere(visit);
  const { latest, outcomes, waitsFor } = yield* look(payment);
  if (!latest) return yield* nowhere(visit);
  if (yield* wentBackAtOnce(latest))
    return yield* message(visit, say("tooLate"), say("tooLateWhy"));
  if (latest.state !== "open") return yield* instead(visit, latest);
  if (yield* isArrived(latest))
    return yield* show(visit, {
      title: say("arrived"),
      refreshAfter: 15,
      body: html`<p class="lead" role="status">${say("arrivedWhy")}</p>`,
    });
  if (!outcomes.includes("unknown") && !(yield* isUnsettled(latest))) {
    const blocked = yield* blockedOffer(visit, latest, yield* Clock.currentTimeMillis);
    if (blocked) return blocked;
    const balance = latest.goods !== null && latest.bill !== null;
    if (balance && (yield* isTheirBrowser(latest))) return yield* toReturn(visit, latest);
    if (balance || (yield* reservationFor(latest)))
      return yield* leave(visit, new URL(yield* payUrl(latest)));
    return yield* leave(visit, yield* cameFrom(latest));
  }
  if (latest.goods !== null) {
    const { money } = yield* writingFor(visit);
    return yield* show(visit, {
      title: say("checkingOrder"),
      refreshAfter: waitsFor > patience ? 15 : 3,
      body: html`<p class="lead">${latest.title} · ${money(latest.amount, latest.currency)}</p>
        <p class="notice" role="status">${say("waitForBank")}</p>
        <a class="button second" href="${visit.url.pathname}">${say("checkOrder")}</a>`,
    });
  }
  return yield* show(visit, {
    title: say("waiting"),
    refreshAfter: waitsFor > patience ? 15 : 3,
    body: html`<p class="lead" role="status">
      ${waitsFor > 5 * patience ? say("waitingLong") : say("waitingWhy")}
    </p>`,
  });
});

/** For the page that shows a provider's form in a frame, which can't tell when it is done. */
export const tellState = Effect.fnUntraced(function* (visit: Visit) {
  const payment = yield* findPayment(visit);
  const state = payment ? (yield* look(payment)).latest?.state : undefined;
  return HttpServerResponse.text(state ?? "missing", { headers: { "Cache-Control": "no-store" } });
});
