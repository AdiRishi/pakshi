import { button, form, formParts, hidden, html, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { cameFrom, toReturn, trouble, writingFor } from "./look.ts";
import { textOf, type Offer, type Shown } from "./offer.ts";
import { everyWord, listOf } from "./page-words.ts";

/** What the buyer typed or left out before, and what was wrong. */
export interface Tried {
  readonly trouble?: string;
  readonly email?: string;
  readonly emailError?: string;
  readonly besideError?: string;
}

/** What is bought, what it costs when, what stops, and what the buyer has to say. */
export const showOffer = Effect.fnUntraced(function* (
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
  const { currency, every, lines } = payment;
  const { deal, credit, due, after, isAutomatic, stops, asksToStop } = offer;
  const price = credit > 0 && deal && !deal.waits ? due + credit : due;
  const first = deal?.waits ? say.dueOn(date(deal.starts)) : say.dueNow;
  const runningPlansOf = (all: Offer["stops"]) =>
    listOf(
      all.map(({ title }) => title),
      language,
    );
  return html`<dl class="sums">
      ${lines.map(
        ({ title, minor }) =>
          html`<div>
            <dt>${title}</dt>
            <dd>${money(minor, currency)}</dd>
          </div>`,
      )}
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
        ? html`<p>${say.stopsOthers(runningPlansOf(stops))}</p>`
        : stops.map(
            (stop) =>
              html`<p>
                ${stop.now ? say.stopsNow(stop.title) : say.stopsOn(stop.title, date(stop.until))}
              </p>`,
          )
    }`;
});
