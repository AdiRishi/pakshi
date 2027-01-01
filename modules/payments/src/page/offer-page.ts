import { followCountry } from "@repo/addresses";
import { exact, sumOf } from "@repo/definition/numbers/server";
import { startOfDay } from "@repo/definition/time";
import {
  type BillingMistakes,
  billingSection,
  companyFields,
  type companyIn,
} from "@repo/invoices/checkout";
import { attributes, button, form, formParts, hidden, html, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { dateText } from "../money-text.ts";
import { endsUnpaid } from "../settling/order-changed.ts";
import { manageUrl } from "../starting/addresses.ts";
import { forVisitors } from "../texts/index.ts";
import { mostAllowed } from "./checkout.ts";
import {
  cameFrom,
  instalmentsFor,
  named,
  reservationFor,
  toReturn,
  trouble,
  writingFor,
} from "./look.ts";
import { textOf, type Offer, type Shown } from "./offer.ts";
import {
  lastPlace,
  invoiceQuestions,
  placeFields,
  typedBefore,
  type TypedMistakes,
  type TypedPlace,
} from "./place.ts";

/** What the buyer typed or left out before, and what was wrong. */
export interface Tried {
  readonly trouble?: string;
  readonly email?: string;
  readonly emailError?: string;
  readonly besideError?: string;
  readonly beside?: string;
  readonly company?: ReturnType<typeof companyIn>;
  readonly billingMistakes?: BillingMistakes;
  readonly mandateMethod?: string;
  readonly place?: TypedPlace;
  readonly placeMistakes?: TypedMistakes;
}
interface Around extends Tried {
  readonly orderUrl: string | null;
  /** Where the owner of a plan signs in, if nobody knows whether it is them. */
  readonly signIn: string | null;
  readonly goesToAnother: boolean;
  /** The name on the bill, for whoever pays it for somebody else. */
  readonly paysFor: string | null;
}

/** What is bought, what it costs when, what stops, and what the buyer has to say. */
export const showOffer = Effect.fnUntraced(function* (
  visit: Visit,
  payment: Payment,
  shown: Shown,
  tried: Around,
) {
  if (shown.kind === "done") return yield* toReturn(visit, payment);
  const { say, date } = yield* writingFor(visit);
  const path = `/pakshi/pay/${payment.secret}`;
  const back = yield* cameFrom(payment);
  if (shown.kind === "owned") {
    const until = Math.max(...shown.stops.map((plan) => plan.until));
    return yield* show(visit, {
      title: say("owned"),
      body: html`<p class="lead">${say("ownedWhy", { plans: named(shown.stops) })}</p>
        ${form(
          { to: path },
          ...shown.stops.map(({ id }) => hidden("stop", id)),
          button(say("ownedStop", { day: date(until) })),
        )}
        <p class="others"><a href="${back.href}" target="_top">${say("ownedKeep")}</a></p>`,
    });
  }

  if (shown.kind === "in_parts") {
    if (!shown.plan)
      return yield* show(visit, {
        title: say("inPartsByThem"),
        body: html`<p class="lead">${say("inPartsByThemWhy")}</p>
          <p class="others"><a href="${back.href}" target="_top">${say("goneBack")}</a></p>`,
      });
    const { title, timesPaid, times } = shown.plan;
    return yield* show(visit, {
      title: say("byParts"),
      body: html`<p class="lead">${say("byPartsWhy", { plan: named([{ title }]) })}</p>
        <p>${say("partsPaid", { paid: String(timesPaid), times: String(times) })}</p>
        <p>
          <a class="button" href="${yield* manageUrl(shown.plan)}" target="_top"
            >${say("byPartsSee")}</a
          >
        </p>
        <p class="others"><a href="${back.href}" target="_top">${say("goneBack")}</a></p>`,
    });
  }

  const { offer } = shown;
  const { missing, companyCountry } = yield* invoiceQuestions(payment);
  const known = payment.buyerPlace ?? (missing && (yield* lastPlace(payment)));
  const { input } = formParts(visit.language);
  const besides = offer.beside;
  const charged = offer.deal?.waits ? 0 : offer.due;
  const { money } = yield* writingFor(visit);
  const reservation = yield* reservationFor(payment);
  const terms = yield* instalmentsFor(payment);
  const deposit = terms && !terms.paid && charged === terms.deposit;
  const balance = payment.goods !== null && payment.bill !== null;
  const personal =
    missing &&
    placeFields(
      missing,
      visit.language,
      tried.place ?? typedBefore(missing.country, known),
      tried.placeMistakes ?? {},
    );
  return yield* show(visit, {
    ...(companyCountry && {
      script: followCountry(companyFields),
      styles: "form:has([name=forCompany]:checked) .personal{display:none}",
    }),
    title: balance ? say("orderBalance") : payment.title,
    body: html`${balance && html`<p class="lead">${payment.title}</p>`}
      ${
        tried.trouble !== undefined
          ? trouble(tried.trouble)
          : terms?.declined &&
            trouble(say("declinedOrder", { amount: money(charged, payment.currency) }))
      }
      ${reservation?.expected.map(
        ({ day, quantity }) =>
          html`<p class="notice">
            ${say("expectedStock", {
              quantity: String(quantity),
              day: { day: startOfDay(day, "UTC"), timeZone: "UTC" },
            })}
          </p>`,
      )}
      ${
        terms &&
        (deposit || terms.paid > 0) &&
        html`<dl class="sums">
          <div>
            <dt>${say("orderTotal")}</dt>
            <dd>${money(terms.total, payment.currency)}</dd>
          </div>
          ${
            deposit
              ? html`<div>
                  <dt>${say("balanceLater")}</dt>
                  <dd>${money(exact(terms.total).minus(charged).units, payment.currency)}</dd>
                </div>`
              : html`<div>
                  <dt>${say(terms.paid === terms.deposit ? "depositReceived" : "orderPaid")}</dt>
                  <dd>${money(terms.paid, payment.currency)}</dd>
                </div>`
          }
        </dl>`
      }
      ${yield* describeOffer(visit, payment, offer, tried, !!deposit)}
      ${tried.signIn !== null && html`<p><a href="${tried.signIn}">${say("isYours")}</a></p>`}
      ${form(
        { to: path },
        companyCountry && html`<button hidden></button>`,
        hidden("at", String(offer.at)),
        hidden("seen", textOf(offer)),
        payment.buyerEmail === null &&
          input({
            name: "email",
            label: say("email"),
            help: say("emailHelp"),
            value: tried.email ?? "",
            error: tried.emailError,
            attributes: { type: "email", autocomplete: "email", inputmode: "email" },
          }),
        missing?.region && personal,
        companyCountry &&
          billingSection({
            language: visit.language,
            billTo: tried.company?.billTo ?? null,
            typed: { billing: tried.company?.billing ?? null },
            mistakes: tried.billingMistakes ?? {},
          }),
        missing && !missing.region && html`<div class="personal">${personal}</div>`,
        besides.length > 0 &&
          html`<fieldset class="field">
            <legend>${say("besideAsk", { plans: named(besides) })}</legend>
            <label class="check"
              ><input
                type="radio"
                name="beside"
                value="stop"
                ${attributes({ checked: tried.beside === "stop" })}
              />
              ${say("besideStop", { day: date(Math.max(...besides.map(({ until }) => until))) })}</label
            >
            <label class="check"
              ><input
                type="radio"
                name="beside"
                value="keep"
                ${attributes({ checked: tried.beside === "keep" })}
              />
              ${say("besideKeep")}</label
            >
            ${tried.besideError !== undefined && html`<p class="wrong">${tried.besideError}</p>`}
          </fieldset>`,
        mandateChoice(visit, offer, tried.mandateMethod),
        button(
          charged > 0
            ? say(deposit ? "payDeposit" : "pay", { amount: money(charged, payment.currency) })
            : say("agree"),
        ),
      )}
      <p class="others">
        ${
          balance
            ? html`<a href="${tried.orderUrl ?? "/"}" target="_top"
                >${say(tried.orderUrl ? "viewOrder" : "goneBack")}</a
              >`
            : html`<a href="${back.href}" target="_top">${say("back")}</a>`
        }
      </p>`,
  });
});

/** Later charges go to the same card or app, so the buyer says it here. */
const mandateChoice = (visit: Visit, { mandateMethods }: Offer, tried?: string) => {
  if (mandateMethods.length < 2) return null;
  const say = forVisitors.in(visit.language);
  const chosen = mandateMethods.find((method) => method === tried) ?? mandateMethods[0];
  return html`<fieldset class="field">
    <legend>${say("mandateAsk")}</legend>
    ${mandateMethods.map(
      (method) =>
        html`<label class="check"
          ><input${attributes({
            type: "radio",
            name: "mandateMethod",
            value: method,
            checked: method === chosen,
          })}> ${say(`mandate_${method}`)}</label
        >`,
    )}
  </fieldset>`;
};

/** What is due now and later, and what stops, in sentences. */
const describeOffer = Effect.fnUntraced(function* (
  visit: Visit,
  payment: Payment,
  offer: Offer,
  { goesToAnother, paysFor }: Around,
  deposit: boolean,
) {
  const { say, money, date } = yield* writingFor(visit);
  const { currency, every, dueOn } = payment;
  const { deal, credit, due, after, isAutomatic, isForAnother, stops, asksToStop, goesOn } = offer;
  const price = credit > 0 && deal && !deal.waits ? sumOf([due, credit]) : due;
  const first = deal?.waits
    ? say("dueOn", { day: date(deal.starts) })
    : say(deposit ? "depositNow" : "dueNow");
  return html`<dl class="sums">
      ${
        credit > 0 &&
        html`<div>
            <dt>${payment.title}</dt>
            <dd>${money(price, currency)}</dd>
          </div>
          <div>
            <dt>${say("less")}</dt>
            <dd>${money(-credit, currency)}</dd>
          </div>`
      }
      <div class="total">
        <dt>${first}</dt>
        <dd>${money(due, currency)}</dd>
      </div>
    </dl>
    ${
      dueOn !== null &&
      html`<p>
        ${say("payBy", { day: dateText(startOfDay(dueOn, "UTC"), visit.language.locale, "UTC") })}
        ${(yield* endsUnpaid(payment)) && say("orderEnds")}
      </p>`
    }
    ${deal?.waits && html`<p><strong>${say("nothingNow")}</strong></p>`}
    ${deal && !deal.waits && due === 0 && html`<p>${say("nothingNow")} ${say(credit > 0 ? "coveredUntil" : "freeUntil", { day: date(deal.until) })}</p>`}
    ${goesToAnother && !isForAnother && html`<p>${paysFor === null ? say("goesTo") : say("goesTo_for", { name: paysFor })}</p>`}
    ${every && isForAnother && html`<p>${paysFor === null ? say(`once_${every}`) : say(`once_${every}_for`, { name: paysFor })}</p>`}
    ${
      after &&
      every &&
      !isForAnother &&
      html`<p>
        ${say(isAutomatic ? "after" : "afterByLink", {
          amount: money(after.amount, currency),
          every: say(every),
          day: date(after.at),
        })}
      </p>`
    }
    ${every && !isForAnother && payment.times !== null && html`<p>${say("inParts", { times: String(payment.times) })}</p>`}
    ${
      offer.mandateMethods.length > 0 &&
      offer.mandateYears !== null &&
      html`<p>
        ${say("mandate", {
          amount: money(mostAllowed(due, payment.price), currency),
          years: String(offer.mandateYears),
        })}
      </p>`
    }
    ${
      asksToStop
        ? html`<p>${say("stopsOthers", { plans: named(stops) })}</p>`
        : stops.map(
            (stop) =>
              html`<p>
                ${stop.now ? say("stopsNow", { plan: stop.title }) : say("stopsOn", { plan: stop.title, day: date(stop.until) })}
              </p>`,
          )
    }
    ${yield* Effect.forEach(goesOn, (plan) =>
      Effect.map(
        manageUrl(plan),
        (url) =>
          html`<p>
            ${say("goesOn", { plan: plan.title, amount: money(plan.price, plan.currency), every: say(plan.every) })}
            <a href="${url}" target="_top">${say("goesOnSee")}</a>
          </p>`,
      ),
    )}`;
});
