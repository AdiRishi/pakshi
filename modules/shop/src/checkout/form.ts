import { followCountry, type PlaceForm } from "@repo/addresses";
import { moneyText } from "@repo/definition/numbers";
import { exact } from "@repo/definition/numbers/server";
import { type Reader, write } from "@repo/definition/texts";
import { describeThing, nameOfThing } from "@repo/definition/values";
import {
  billingSection,
  companyFields,
  companyLabels,
  placeInputs,
  showCountryFields,
} from "@repo/invoices/checkout";
import { attributes, form, formParts, hidden, html, notice, type Html } from "@repo/pages";

import { buyerStyles } from "../buyer-styles.ts";
import { amountOf } from "../rules/totals.ts";
import { expectedOn, forVisitors, type SayToBuyers } from "../texts/index.ts";
import { fieldsOf, type Mistakes, type Typed } from "./answers.ts";
import { tellDifference } from "./differences.ts";
import { followDelivery } from "./follow-delivery.ts";
import { nameOfCountry, sayNone, whyNone } from "./no-delivery.ts";
import { deliveryOf, payByOf, type Quote } from "./quote.ts";

/** The parts of the page that another country can change, by their ID. */
const ofCountry = {
  sums: "country-sums",
  changes: "country-changes",
  payment: "country-payment",
  seen: "country-seen",
  phone: "country-phone",
  place: "country-place",
} as const;
const showFields = "show-fields";

const delivery = {
  country: "country",
  button: showFields,
  looks: "yes",
  parts: Object.values(ofCountry),
  region: "region",
  postcode: "postcode",
};

export interface Shown {
  readonly path: string;
  readonly back: string;
  readonly quote: Quote;
  /** Where the site delivers. */
  readonly countries: readonly string[];
  readonly language: Reader;
  /** What an address needs in the country that is chosen. */
  readonly place: PlaceForm;
  /** The same for the billing address, if they buy for a company. */
  readonly billTo: PlaceForm | null;
  readonly typed: Typed;
  readonly mistakes: Mistakes;
  /** What is wrong with the code in the cart. */
  readonly codeProblem: string | null;
  readonly previousTotal: string | null;
  readonly previousToday: string | null;
  readonly trouble: string | null;
}

type Way = Quote["deliveries"][number];

function writeWay(
  way: Way,
  say: SayToBuyers,
  money: (amount: number) => string,
  { previousTotal, previousToday }: Shown,
) {
  const { cash, deposit } = way;
  const common = (offer: Pick<Way, "seen" | "total" | "tax">) => ({
    seen: offer.seen,
    price: way.price ? money(way.price) : say("free"),
    total: money(offer.total),
    tax: offer.tax === null ? "" : money(offer.tax),
  });
  const online = common(way);
  const sameTotal = previousTotal === online.total;
  const balance = deposit === null ? "" : money(exact(way.total).minus(deposit).units);
  const today = money(deposit ?? way.total);
  return {
    way,
    online: {
      ...online,
      accept: sameTotal
        ? say("acceptToday", { amount: today })
        : say("acceptTotal", { amount: online.total }),
      change:
        previousToday && previousToday !== today && sameTotal
          ? say("changedToday", { before: previousToday, amount: today })
          : "",
      today,
      deposit: deposit === null ? "" : today,
      balance,
      when: balance ? say(way.collects ? "beforePickup" : "beforeDispatch") : "",
      help: balance ? say("balanceHelp", { amount: balance }) : "",
      button: way.total
        ? say(balance ? "payDeposit" : "pay", { amount: today })
        : say("placeOrder"),
      fee: "",
      rounding: "",
    },
    cash: cash && {
      ...common(cash),
      change: "",
      accept: say("acceptTotal", { amount: money(cash.total) }),
      today: "",
      deposit: "",
      balance: "",
      when: "",
      help: "",
      button: say("orderFor", { amount: money(cash.total) }),
      fee: cash.fee ? money(cash.fee) : "",
      rounding: cash.odd ? money(-cash.odd) : "",
    },
  };
}

type Terms = ReturnType<typeof writeWay>["online"];

const row = (label: string | Html, terms: Terms, key: keyof Terms, style?: string) =>
  html`<div${attributes({ class: style, hidden: !terms[key], "data-row": true })}>
    <dt>${label}</dt>
    <dd data-value="${key}">${terms[key]}</dd>
  </div>`;

function summary(
  { quote, back }: Shown,
  terms: Terms | null | undefined,
  say: SayToBuyers,
  money: (amount: number) => string,
) {
  const { things, code, discount } = quote;
  const canSplit = quote.deliveries.some(({ deposit }) => deposit !== null);
  return html`<details class="summary" id="${ofCountry.sums}" open>
    <summary>${say("yourOrder")} <strong data-value="total">${terms?.total}</strong>
    <span${attributes({ hidden: !terms?.deposit, "data-row": true })}>${say("dueToday")} <strong data-value="deposit">${terms?.deposit}</strong></span></summary>
    <h2>${say("yourOrder")} <a href="${back}" target="_top">${say("back")}</a></h2>
    <dl class="sums">
      ${things.map(
        (thing) =>
          html`<div class="item">
            <dt>
              ${thing.image && html`<img src="${thing.image.$image.url}" alt="" />`}
              <span
                ><strong>${describeThing(thing)}</strong>
                ${thing.note && html`<span class="help">${thing.note}</span>`}
                ${thing.comesOn && html`<span class="help">${expectedOn(thing.comesOn, say)}</span>`}</span
              >
            </dt>
            <dd>${money(amountOf(thing))}</dd>
          </div>`,
      )}
      ${
        code.takes &&
        html`<div>
          <dt>${say("discount", { code: code.name })}</dt>
          <dd>${money(-discount)}</dd>
        </div>`
      }
      ${
        terms && [
          row(say("forDelivery"), terms, "price"),
          quote.deliveries.some(({ cash }) => cash?.fee) && row(say("cash"), terms, "fee"),
          quote.deliveries.some(({ cash }) => cash?.odd) && row(say("rounding"), terms, "rounding"),
          row(say("total"), terms, "total", "total"),
          row(say("includedTax"), terms, "tax"),
          canSplit && row(say("depositToday"), terms, "deposit", "total"),
          canSplit && row(say("balance"), terms, "balance"),
        ]
      }
    </dl>
  </details>`;
}

const deliveryOption = ({ way, online, cash }: ReturnType<typeof writeWay>, chosen: Way) => {
  const data = (terms: Terms, prefix: string) =>
    Object.entries(terms).flatMap(([name, value]) => attributes({ [prefix + name]: value }));
  return html`<label class="check">
    <input${attributes({
      type: "radio",
      name: "delivery",
      value: way.id,
      checked: way === chosen,
      "data-pickup": way.collects,
    })}${data(online, "data-")}${cash && data(cash, "data-cash-")} />
    <span
      >${way.name},
      <strong>${online.price}</strong
      >${way.help && html`<span class="help">${way.help}</span>`}</span
    >
  </label>`;
};

const howToPay = (
  { quote }: Shown,
  chosen: Way,
  payBy: "online" | "cash",
  say: SayToBuyers,
  money: (minorUnits: number) => string,
) => {
  const offered = quote.deliveries.find(({ cash }) => cash)?.cash;
  if (!offered) return "";
  const option = (value: "online" | "cash", title: string | Html, help: string) =>
    html`<label class="check"
      ><input${attributes({ type: "radio", name: "payBy", value, checked: value === payBy })} />
      <span
        >${title}<span class="help"><br />${help}</span></span
      ></label
    >`;
  const title =
    offered.fee > 0
      ? html`${say("cash")}, <strong>+${money(offered.fee)}</strong>`
      : html`${say("cash")}`;
  return html`<fieldset${attributes({ class: "field", id: "cash-choice", hidden: !chosen.cash })}>
    <legend>${say("howToPay")}</legend>
    ${quote.online && option("online", say("payNow"), say("payNowHelp"))}
    ${option("cash", title, say("cashHelp"))}
  </fieldset>`;
};

/** The page for the address and the delivery, whose button asks for the money. */
export function checkoutForm(shown: Shown) {
  const { path, back, quote, countries, language, place, typed, mistakes } = shown;
  const { codeProblem, trouble } = shown;
  const say = forVisitors.in(language);
  const parts = formParts(language);
  const money = (minorUnits: number) => moneyText(minorUnits, quote.currency, language.locale);
  const collects = quote.deliveries.some((way) => way.collects);
  const chosen = deliveryOf(quote, typed.delivery);
  const payBy = chosen ? payByOf(quote, chosen, typed.payBy) : "online";
  const choices = quote.deliveries.map((way) => writeWay(way, say, money, shown));
  const selected = choices.find(({ way }) => way === chosen);
  const terms = payBy === "cash" ? selected?.cash : selected?.online;
  const { input } = parts;
  const chooseCountry = html`<div class="field">
    <label for="field-country">${say("country")}</label>
    <select id="field-country" name="country" autocomplete="country">
      ${countries.map(
        (one) =>
          html`<option value="${one}" ${one === quote.country && html`selected`}>
            ${nameOfCountry(one, language)}
          </option>`,
      )}
    </select>
    <p id="${showFields}">
      <button class="second" name="looks" value="yes">${write(showCountryFields, language)}</button>
    </p>
  </div>`;
  /** In the order of the page. */
  const labels: readonly (readonly [keyof Mistakes, string])[] = [
    ["email", say("email")],
    ["name", say("name")],
    ["phone", say("phone")],
    ...place.rows.flat().map((part) => [part, place.labels[part]] as const),
    ...companyLabels(shown),
  ];
  const wrong = labels.flatMap(([name, label]) => {
    const error = mistakes[name];
    return error === undefined ? [] : [{ name, label, error }];
  });

  const why = whyNone(quote);
  const lookup =
    quote.goesToCountry && (why !== null || quote.asksForPlace || quote.pending.length > 0);
  const changes =
    quote.requiresAcceptance &&
    html`<div class="notice review" role="alert">
      <p><strong>${trouble ?? say("reviewChanges")}</strong></p>
      ${quote.differences.map((difference) => html`<p>${tellDifference(difference, say, quote.currency)}</p>`)}
      ${codeProblem && html`<p>${codeProblem}</p>`}
      <p${attributes({ hidden: !terms?.change, "data-row": true })}><span data-value="change">${terms?.change}</span></p>
      ${
        shown.previousTotal &&
        terms &&
        shown.previousTotal !== terms.total &&
        html`<p>
          ${say("previous")} <bdi>${shown.previousTotal}</bdi>. ${say("total")}
          <strong data-value="total">${terms.total}</strong>
        </p>`
      }
    </div>`;
  return {
    title: say("title"),
    styles: buyerStyles,
    script: `${followDelivery}${followCountry(delivery, companyFields)}`,
    body: html`<p class="lead">${say("lead")} <a href="${back}" target="_top">${say("back")}</a></p>
      ${parts.mistakes(wrong)}
      <div id="${ofCountry.changes}">${changes || (trouble && notice(trouble, true))}</div>
      <div class="purchase">
        ${summary(shown, terms, say, money)}
        ${form(
          { to: path },
          // Enter in a field presses the first button of a form.
          html`<button hidden></button>
            <div id="${ofCountry.seen}">
              ${hidden("seen", terms?.seen ?? "")} ${hidden("previousTotal", terms?.total ?? "")}
              ${hidden("previousToday", terms?.today ?? "")} ${hidden(fieldsOf, quote.country)}
            </div>
            <h2>${say("contact")}</h2>
            ${input({
              name: "email",
              label: say("email"),
              help: say("emailHelp"),
              value: typed.email,
              error: mistakes.email,
              attributes: { type: "email", autocomplete: "email", inputmode: "email" },
            })}
            <div class="fields">
              ${input({ name: "name", label: say("name"), value: typed.name, error: mistakes.name, attributes: { autocomplete: "name" } })}
              <div id="${ofCountry.phone}">
                ${input({
                  name: "phone",
                  label: say("phone"),
                  help: say("phoneHelp"),
                  value: typed.phone,
                  error: mistakes.phone,
                  optional: true,
                  attributes: {
                    type: "tel",
                    autocomplete: "tel",
                    required: place.needsPhone && !chosen?.collects,
                    "data-shipping-required": place.needsPhone,
                  },
                })}
              </div>
            </div>
            <section>
              <h2>${say("forDelivery")}</h2>
              ${countries.length > 1 ? chooseCountry : hidden("country", quote.country)}
              <div id="${ofCountry.place}">
                ${why && notice(write(sayNone(quote, language), language), !chosen && why !== "say_where")}
                ${
                  chosen &&
                  html`<fieldset class="field">
                    <legend>${say("delivery")}</legend>
                    <div class="options">
                      ${choices.map((option) => deliveryOption(option, chosen))}
                    </div>
                  </fieldset>`
                }
                ${
                  quote.goesToCountry &&
                  html`<div${attributes({ id: !lookup && "shipping-address" })}>
                <h3>${say("address")}</h3>
                ${collects && html`<p class="help">${say("addressOnly")}</p>`}
                ${input({
                  name: "recipient",
                  label: say("recipient"),
                  help: say("recipientHelp"),
                  value: typed.recipient,
                  optional: true,
                  attributes: { autocomplete: "shipping name" },
                })}
                ${placeInputs(place, language, {
                  nameOf: (part) => part,
                  valueOf: (part) => typed[part],
                  mistakeOf: (part) => mistakes[part],
                })}
              </div>`
                }
                ${lookup && html`<button${attributes({ class: terms && "second", name: "looks", value: "yes" })}>${say("showDeliveries")}</button>`}
              </div>
            </section>
            ${quote.issuer !== null && billingSection(shown)}
            <div id="${ofCountry.payment}">
              ${
                chosen &&
                terms &&
                html`<section>
                  <h2>${say("payment")}</h2>
                  ${howToPay(shown, chosen, payBy, say, money)}
                  ${quote.things.map((thing) => thing.comesOn && notice(`${nameOfThing(thing)} × ${thing.waiting}. ${expectedOn(thing.comesOn, say)}`))}
                  <dl class="sums" aria-live="polite">
                    ${row(say("total"), terms, "total")}
                    ${row(html`<span data-value="when">${terms.when}</span>`, terms, "balance")}
                    ${row(say("dueToday"), terms, "today", "today total")}
                  </dl>
                  ${
                    quote.requiresAcceptance &&
                    html`<label class="check">
                      <input
                        type="checkbox"
                        name="acceptedChanges"
                        value="yes"
                        required
                        autocomplete="off"
                      />
                      <span data-value="accept">${terms.accept}</span>
                    </label>`
                  }
                  <button data-value="button">${terms.button}</button>
                  <p class="help" data-value="help">${terms.help}</p>
                </section>`
              }
            </div>`,
        )}
      </div>`,
  };
}
