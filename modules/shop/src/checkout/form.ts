import { autoComplete, isNumber, type PlaceForm, type PlacePart } from "@repo/addresses";
import { type Reader, write } from "@repo/definition/texts";
import { describeThing, moneyText, nameOfThing } from "@repo/definition/values";
import { attributes, form, formParts, hidden, html, notice, type Html } from "@repo/pages";

import { expectedOn, forVisitors, type SayToBuyers } from "../texts/index.ts";
import { type Field, fieldsOf, type Mistakes, type Typed } from "./answers.ts";
import { tellDifference } from "./differences.ts";
import { followCountry, ofCountry, showFields } from "./follow-country.ts";
import { followDelivery, ofCash, ofDelivery } from "./follow-delivery.ts";
import { nameOfCountry, sayNone, whyNone } from "./no-delivery.ts";
import { deliveryOf, payByOf, type Quote } from "./quote.ts";

export interface Shown {
  readonly path: string;
  readonly back: string;
  readonly quote: Quote;
  /** Where the site delivers. */
  readonly countries: readonly string[];
  readonly language: Reader;
  /** What an address needs in the country that is chosen. */
  readonly place: PlaceForm;
  readonly typed: Typed;
  readonly mistakes: Mistakes;
  /** What is wrong with the code in the cart. */
  readonly codeProblem: string | null;
  readonly trouble: string | null;
}

/** What is in the order and what it costs. */
const sums = (
  { things, code, discount, deliveries }: Quote,
  chosen:
    | { readonly price: string; readonly total: string; readonly rounding?: string | null }
    | undefined,
  /** For paying at the door, which nobody pays online. */
  cash: { readonly fee: string; readonly isPaid: boolean } | null,
  say: SayToBuyers,
  money: (minorUnits: number) => string,
) =>
  html`<dl class="sums">
    ${things.map(
      (thing) =>
        html`<div>
          <dt>
            ${describeThing(thing)}${thing.comesOn && html`<br /><strong>${expectedOn(thing.comesOn, say)}</strong>`}
          </dt>
          <dd>${money(thing.price * thing.quantity)}</dd>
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
      chosen &&
      html`<div>
          <dt>${say("forDelivery")}</dt>
          <dd id="${ofDelivery.price}">${chosen.price}</dd>
        </div>
        ${
          cash &&
          html`<div${attributes({ id: ofCash.fee, hidden: !cash.isPaid })}>
            <dt>${say("cash")}</dt>
            <dd>${cash.fee}</dd>
          </div>`
        }
        ${
          deliveries.some(({ cash }) => cash?.odd) &&
          html`<div${attributes({ id: ofCash.rounding, hidden: !chosen.rounding })}>
            <dt>${say("rounding")}</dt>
            <dd>${chosen.rounding ?? ""}</dd>
          </div>`
        }
        <div class="total">
          <dt>${say("total")}</dt>
          <dd id="${ofDelivery.total}" aria-live="polite">${chosen.total}</dd>
        </div>`
    }
  </dl>`;

type Way = Quote["deliveries"][number];

/** What the page says for one way of delivery. */
const writeWay = (way: Way, say: SayToBuyers, money: (minorUnits: number) => string) => {
  const amount = way.total;
  const total = money(amount);
  const { cash } = way;
  const atDoor = cash && {
    seen: cash.seen,
    total: money(cash.total),
    rounding: cash.odd ? money(-cash.odd) : null,
    button: say("orderFor", { amount: money(cash.total) }),
  };
  return {
    total,
    price: way.price === 0 ? say("free") : money(way.price),
    button: amount === 0 ? say("placeOrder") : say("pay", { amount: total }),
    atDoor,
  };
};

const deliveries = (
  { quote, language }: Shown,
  chosen: Way | undefined,
  say: SayToBuyers,
  money: (minorUnits: number) => string,
) => {
  const why = whyNone(quote);
  const none =
    why && notice(write(sayNone(quote, language), language), !chosen && why !== "say_where");
  if (!chosen) return none;
  return html`${none}
    <fieldset class="field">
      <legend>${say("delivery")}</legend>
      ${quote.deliveries.map((way) => {
        const { total, price, button, atDoor } = writeWay(way, say, money);
        return html`<label class="check"
          ><input${attributes({
            type: "radio",
            name: "delivery",
            value: way.id,
            checked: way === chosen,
            "data-seen": way.seen,
            "data-price": price,
            "data-total": total,
            "data-button": button,
            "data-cash-seen": atDoor && atDoor.seen,
            "data-cash-total": atDoor && atDoor.total,
            "data-rounding": atDoor && atDoor.rounding,
            "data-cash-button": atDoor && atDoor.button,
          })} />
          <span
            >${way.name}, <strong>${price}</strong>${
              way.help && html`<span class="help"><br />${way.help}</span>`
            }</span
          ></label
        >`;
      })}
    </fieldset>`;
};

/** Whether the buyer pays now or at the door, if both are possible with one of the deliveries. */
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
  return html`<fieldset${attributes({ class: "field", id: ofCash.choice, hidden: !chosen.cash })}>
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
  const written = chosen && writeWay(chosen, say, money);
  const ofChosen =
    written && (payBy === "cash" && written.atDoor ? { ...written, ...written.atDoor } : written);
  const fee = quote.deliveries.find(({ cash }) => cash && cash.fee > 0)?.cash?.fee;
  const { input, select } = parts;
  const ofPlace = (part: PlacePart) => {
    const about = {
      name: part,
      label: place.labels[part],
      value: typed[part],
      error: mistakes[part],
      optional: !place.needs.includes(part),
      attributes: {
        autocomplete: autoComplete[part],
        inputmode: part === "postcode" && place.postcode && isNumber(place.postcode) && "numeric",
      },
    };
    return part === "region" && place.regions.length
      ? select({
          ...about,
          options: place.regions.map(({ code, name }) => ({ value: code, label: name })),
        })
      : input(about);
  };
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
      <button class="second" name="looks" value="yes">${say("showFields")}</button>
    </p>
  </div>`;
  /** In the order of the page. */
  const labels: readonly (readonly [Field, string])[] = [
    ["email", say("email")],
    ["name", say("name")],
    ["phone", say("phone")],
    ...place.rows.flat().map((part) => [part, place.labels[part]] as const),
  ];
  const wrong = labels.flatMap(([name, label]) => {
    const error = mistakes[name];
    return error === undefined ? [] : [{ name, label, error }];
  });

  return {
    title: say("title"),
    wide: true,
    script: `${followDelivery}${countries.length > 1 ? followCountry : ""}`,
    body: html`<p class="lead">${say("lead")}</p>
      ${parts.mistakes(wrong)} ${trouble !== null && notice(trouble, true)}
      <div id="${ofCountry.sums}">
        ${quote.differences.map((difference) => notice(tellDifference(difference, say, quote.currency)))}
        ${codeProblem !== null && notice(codeProblem)}
        <h2>${say("yourOrder")}</h2>
        ${sums(quote, ofChosen, fee === undefined ? null : { fee: money(fee), isPaid: payBy === "cash" }, say, money)}
      </div>
      ${form(
        { to: path },
        // Enter in a field presses the first button of a form.
        html`<button hidden></button>`,
        html`<div id="${ofCountry.seen}">
          ${hidden("seen", payBy === "cash" ? (chosen?.cash?.seen ?? "") : (chosen?.seen ?? ""))}${hidden(fieldsOf, quote.country)}
        </div>`,
        input({
          name: "email",
          label: say("email"),
          help: say("emailHelp"),
          value: typed.email,
          error: mistakes.email,
          attributes: { type: "email", autocomplete: "email", inputmode: "email" },
        }),
        input({
          name: "name",
          label: say("name"),
          value: typed.name,
          error: mistakes.name,
          attributes: { autocomplete: "name" },
        }),
        html`<div id="${ofCountry.phone}">
          ${input({
            name: "phone",
            label: say("phone"),
            help: say("phoneHelp"),
            value: typed.phone,
            error: mistakes.phone,
            optional: !place.needsPhone,
            attributes: { type: "tel", autocomplete: "tel" },
          })}
        </div>`,
        countries.length > 1 ? chooseCountry : hidden("country", quote.country),
        html`<div id="${ofCountry.place}">
          ${deliveries(shown, chosen, say, money)}
          ${
            (ofChosen || quote.goesToCountry) && [
              html`<h2>${say("address")}</h2>
                ${collects && html`<p>${say("addressOnly")}</p>`}`,
              place.rows.flat().map(ofPlace),
              chosen && howToPay(shown, chosen, payBy, say, money),
              quote.things.flatMap((thing) =>
                thing.comesOn
                  ? [
                      notice(
                        `${nameOfThing(thing)} × ${thing.waiting}. ${expectedOn(thing.comesOn, say)}`,
                      ),
                    ]
                  : [],
              ),
              ofChosen && html`<button id="${ofDelivery.button}">${ofChosen.button}</button>`,
              // Whoever can collect it may find a way to their address too.
              whyNone(quote) !== null &&
                quote.goesToCountry &&
                html`<button${attributes({ class: ofChosen && "second", name: "looks", value: "yes" })}>
                  ${say("showDeliveries")}
                </button>`,
            ]
          }
        </div>`,
      )}
      <p class="others"><a href="${back}" target="_top">${say("back")}</a></p>`,
  };
}
