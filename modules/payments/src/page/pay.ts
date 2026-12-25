import { isAddress } from "@repo/email";
import { button, form, formParts, goOn, hidden, html, leave, show, type Visit } from "@repo/pages";
import { Call } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { cancelRenewal } from "../renewing/cancel.ts";
import { settle, type Outcome } from "../settling/settle.ts";
import { payUrl } from "../starting/addresses.ts";
import { needsAccount } from "../starting/buyer.ts";
import { currentPerson } from "../starting/people.ts";
import { saleOf } from "../starting/start.ts";
import { confirm } from "./confirm.ts";
import { showEntrance } from "./entrance.ts";
import { cameFrom, message, toReturn, trouble, writingFor } from "./look.ts";
import { offerFor, textOf, type Offer, type Shown } from "./offer.ts";
import { everyWord, listOf } from "./words.ts";

const minute = 60_000;
/** After this long, the waiting page says that it can take a while. */
const patience = minute;
const secretIn = ({ url }: Visit) => url.pathname.split("/")[3] ?? "";

const findPayment = Effect.fnUntraced(function* (visit: Visit) {
  const books = yield* Books;
  const [payment] = yield* books.payments(books.sql`secret = ${secretIn(visit)}`);
  return payment ?? null;
});

const nowhere = Effect.fnUntraced(function* (visit: Visit) {
  const { say } = yield* writingFor(visit);
  return yield* message(visit, say.missing, say.missingWhy, { status: 404 });
});

/** What the page says instead when nobody can pay this any more. */
const instead = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  if (payment.state !== "closed") return yield* toReturn(visit, payment);
  const { say } = yield* writingFor(visit);
  const back = html`<p>
    <a class="button second" href="${(yield* cameFrom(payment)).href}" target="_top"
      >${say.goneBack}</a
    >
  </p>`;
  return yield* message(visit, say.closed, say.closedWhy, { more: back });
});

/**
 * The payment as this visitor would pay it, with their account. It answers with a page if they can't
 * go on, for example with the sign-in page. Nothing is saved before they agree.
 */
const asBuyer = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  const person = yield* currentPerson;
  const mustSignIn = yield* needsAccount(saleOf(payment));
  if (mustSignIn && (!person || (payment.accountId !== null && payment.accountId !== person.id))) {
    const { say } = yield* writingFor(visit);
    const { pages } = (yield* Call).release.definition;
    const own = visit.framed ? undefined : pages.signIn;
    const signIn = new URL(own ?? "/pakshi/sign-in", visit.url);
    signIn.searchParams.set("returnTo", yield* payUrl(payment));
    if (!person) return { page: yield* goOn(visit, signIn.href) };
    const more = html`<p><a class="button" href="${signIn.href}">${say.signIn}</a></p>`;
    return { page: yield* message(visit, say.other, say.otherWhy, { more, status: 403 }) };
  }
  const isTheirs =
    mustSignIn ||
    payment.buyerEmail === null ||
    payment.buyerEmail.toLowerCase() === person?.email.toLowerCase();
  // The site can send a bill to one person, and another one with an account pays it.
  if (!person || payment.accountId !== null || !isTheirs) return { payment };
  return {
    payment: {
      ...payment,
      accountId: person.id,
      buyerEmail: payment.buyerEmail ?? person.email,
      buyerName: payment.buyerName ?? person.name,
    },
  };
});

export const showPayment = Effect.fnUntraced(function* (visit: Visit) {
  const payment = yield* findPayment(visit);
  if (!payment) return yield* nowhere(visit);
  if (payment.state !== "open") return yield* instead(visit, payment);
  return yield* showLatest(visit, payment, {});
});

const showLatest = Effect.fnUntraced(function* (visit: Visit, payment: Payment, tried: Tried) {
  const buyer = yield* asBuyer(visit, payment);
  if (buyer.page) return buyer.page;
  const now = yield* Clock.currentTimeMillis;
  return yield* showOffer(visit, buyer.payment, yield* offerFor(buyer.payment, now), tried);
});

interface Tried {
  readonly trouble?: string;
  readonly email?: string;
  readonly emailError?: string;
  readonly besideError?: string;
}

const showOffer = Effect.fnUntraced(function* (
  visit: Visit,
  payment: Payment,
  shown: Shown,
  tried: Tried,
) {
  if (shown.kind === "done") return yield* toReturn(visit, payment);
  const { say, date } = yield* writingFor(visit);
  const { language } = visit;
  const path = `/pakshi/pay/${payment.secret}`;
  const back = yield* cameFrom(payment);
  if (shown.kind === "owned") {
    const plans = listOf(
      shown.stops.map(({ title }) => title),
      language,
    );
    const until = Math.max(...shown.stops.map((plan) => plan.until));
    return yield* show(visit, {
      title: say.owned,
      body: html`<h1>${say.owned}</h1>
        <p class="lead">${say.ownedWhy(plans)}</p>
        ${form(
          { to: path },
          ...shown.stops.map(({ id }) => hidden("stop", id)),
          button(say.ownedStop(date(until))),
        )}
        <p class="others"><a href="${back.href}" target="_top">${say.ownedKeep}</a></p>`,
    });
  }

  const { offer } = shown;
  const { input } = formParts(language.texts);
  const besides = offer.beside;
  const charged = offer.deal?.waits ? 0 : offer.due;
  const { money } = yield* writingFor(visit);
  return yield* show(visit, {
    title: payment.title,
    body: html`<h1>${payment.title}</h1>
      ${tried.trouble !== undefined && trouble(tried.trouble)}
      ${yield* describeOffer(visit, payment, offer)}
      ${form(
        { to: path },
        hidden("at", String(offer.at)),
        hidden("seen", textOf(offer)),
        payment.buyerEmail === null &&
          input({
            name: "email",
            label: say.email,
            help: say.emailHelp,
            value: tried.email ?? "",
            error: tried.emailError,
            attributes: { type: "email", autocomplete: "email", inputmode: "email" },
          }),
        besides.length > 0 &&
          html`<fieldset class="field">
            <legend>
              ${say.besideAsk(
                listOf(
                  besides.map(({ title }) => title),
                  language,
                ),
              )}
            </legend>
            <label class="check"
              ><input type="radio" name="beside" value="stop" />
              ${say.besideStop(date(Math.max(...besides.map(({ until }) => until))))}</label
            >
            <label class="check"
              ><input type="radio" name="beside" value="keep" /> ${say.besideKeep}</label
            >
            ${tried.besideError !== undefined && html`<p class="wrong">${tried.besideError}</p>`}
          </fieldset>`,
        button(charged > 0 ? say.pay(money(charged, payment.currency)) : say.agree),
      )}
      <p class="others"><a href="${back.href}" target="_top">${say.back}</a></p>`,
  });
});

/** What is due now and later, and what stops, in sentences. */
const describeOffer = Effect.fnUntraced(function* (visit: Visit, payment: Payment, offer: Offer) {
  const { say, money, date } = yield* writingFor(visit);
  const { language } = visit;
  const { currency, every } = payment;
  const { deal, credit, due, after, isAutomatic, stops, asksToStop } = offer;
  const price = credit > 0 && deal && !deal.waits ? due + credit : due;
  const first = deal?.waits ? say.dueOn(date(deal.starts)) : say.dueNow;
  const plansOf = (all: Offer["stops"]) =>
    listOf(
      all.map(({ title }) => title),
      language,
    );
  return html`<dl class="sums">
      ${
        credit > 0 &&
        html`<div>
            <dt>${payment.title}</dt>
            <dd>${money(price, currency)}</dd>
          </div>
          <div>
            <dt>${say.less}</dt>
            <dd>${money(-credit, currency)}</dd>
          </div>`
      }
      <div class="total">
        <dt>${first}</dt>
        <dd>${money(due, currency)}</dd>
      </div>
    </dl>
    ${deal?.waits && html`<p><strong>${say.nothingNow}</strong></p>`}
    ${deal && !deal.waits && due === 0 && html`<p>${say.nothingNow} ${say.coveredUntil(date(deal.until))}</p>`}
    ${
      after &&
      every &&
      html`<p>
        ${(isAutomatic ? say.after : say.afterByLink)(
          money(after.amount, currency),
          everyWord(every, language),
          date(after.at),
        )}
      </p>`
    }
    ${
      asksToStop
        ? html`<p>${say.stopsOthers(plansOf(stops))}</p>`
        : stops.map(
            (stop) =>
              html`<p>
                ${stop.now ? say.stopsNow(stop.title) : say.stopsOn(stop.title, date(stop.until))}
              </p>`,
          )
    }`;
});

const textIn = (answers: FormData, name: string) => {
  const value = answers.get(name);
  return value instanceof File || value === null ? null : value.trim();
};

export const answerPayment = Effect.fnUntraced(function* (visit: Visit, answers: FormData) {
  const payment = yield* findPayment(visit);
  if (!payment) return yield* nowhere(visit);
  if (payment.state !== "open") return yield* instead(visit, payment);
  const buyer = yield* asBuyer(visit, payment);
  if (buyer.page) return buyer.page;
  const { say } = yield* writingFor(visit);
  const stops = answers.getAll("stop").filter(Predicate.isString);
  if (stops.length) return yield* stopOwned(visit, buyer.payment, stops);

  const lookAgain = Effect.fnUntraced(function* (tried: Tried) {
    const latest = yield* findPayment(visit);
    if (!latest) return yield* nowhere(visit);
    if (latest.state !== "open") return yield* instead(visit, latest);
    return yield* showLatest(visit, latest, tried);
  });
  const typed = textIn(answers, "email");
  const at = Number(textIn(answers, "at"));
  if (buyer.payment.buyerEmail === null && !isAddress(typed ?? ""))
    return yield* lookAgain({ email: typed ?? "", emailError: say.emailWrong });

  const beside = textIn(answers, "beside");
  const confirmed = yield* confirm(buyer.payment.id, {
    at: Number.isSafeInteger(at) ? at : 0,
    seen: textIn(answers, "seen") ?? "",
    accountId: buyer.payment.accountId,
    email: buyer.payment.buyerEmail ?? typed,
    name: buyer.payment.buyerName,
    beside: beside === "stop" || beside === "keep" ? beside : null,
    language: visit.language,
  });
  switch (confirmed.next) {
    case "provider":
      return yield* showEntrance(visit, `/pakshi/pay/${payment.secret}`, confirmed.entrance);
    case "wait":
      return yield* goOn(visit, `/pakshi/pay/${payment.secret}/back`);
    case "look_again":
      return yield* lookAgain({ trouble: say.changed, ...(typed !== null && { email: typed }) });
    case "missing":
      return yield* lookAgain({
        besideError: say.besideMissing,
        ...(typed !== null && { email: typed }),
      });
    case "try_later":
      return yield* lookAgain({ trouble: say.tryLater });
    case "gone": {
      const more = html`<p>
        <a class="button" href="${(yield* cameFrom(payment)).href}" target="_top"
          >${say.goneBack}</a
        >
      </p>`;
      return yield* message(visit, say.gone, say.goneWhy, { more });
    }
  }
});

/** They own what the new plan opens, so only the old ones have to stop. */
const stopOwned = Effect.fnUntraced(function* (
  visit: Visit,
  payment: Payment,
  stops: readonly string[],
) {
  const shown = yield* offerFor(payment, yield* Clock.currentTimeMillis);
  const offered = shown.kind === "owned" ? shown.stops.map(({ id }) => id) : [];
  for (const id of stops.filter((one) => offered.includes(one))) yield* cancelRenewal(id);
  return yield* toReturn(visit, payment);
});

/** Looks at everything that this payment waits for. */
const look = Effect.fnUntraced(function* (payment: Payment) {
  const books = yield* Books;
  const attempts = yield* books.attempts(
    books.sql`payment_id = ${payment.id} AND look_at IS NOT NULL AND state <> 'late'`,
  );
  const outcomes: Outcome[] = [];
  for (const { id } of attempts) outcomes.push(yield* settle(id));
  const latest = attempts.at(-1);
  return {
    latest: yield* books.payment(payment.id),
    outcomes,
    waitsFor: latest ? books.now - latest.createdAt : 0,
  };
});

/** Where the buyer comes back to, paid or not. It asks the provider, and believes nothing else. */
export const comeBack = Effect.fnUntraced(function* (visit: Visit) {
  const payment = yield* findPayment(visit);
  const { say } = yield* writingFor(visit);
  if (!payment) return yield* nowhere(visit);
  const { latest, outcomes, waitsFor } = yield* look(payment);
  if (!latest) return yield* nowhere(visit);
  if (latest.closedBecause === "sent_back")
    return yield* message(visit, say.sentBack, say.sentBackWhy);
  if (latest.state === "paid" || latest.state === "agreed" || latest.state === "processing")
    return yield* toReturn(visit, latest);
  if (latest.state === "closed") return yield* instead(visit, latest);
  if (!outcomes.includes("unknown")) return yield* leave(visit, yield* cameFrom(latest));
  return yield* show(visit, {
    title: say.waiting,
    refreshAfter: waitsFor > patience ? 15 : 3,
    body: html`<h1>${say.waiting}</h1>
      <p class="lead" role="status">
        ${waitsFor > 5 * patience ? say.waitingLong : say.waitingWhy}
      </p>`,
  });
});

/** For the page that shows a provider's form in a frame, which can't tell when it is done. */
export const tellState = Effect.fnUntraced(function* (visit: Visit) {
  const payment = yield* findPayment(visit);
  const state = payment ? (yield* look(payment)).latest?.state : undefined;
  return HttpServerResponse.text(state ?? "missing", { headers: { "Cache-Control": "no-store" } });
});
