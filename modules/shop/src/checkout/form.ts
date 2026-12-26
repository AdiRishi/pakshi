import { autoComplete, isNumber, type PlaceForm, type PlacePart } from "@repo/addresses";
import type { Reader } from "@repo/definition/texts";
import { describeThing, moneyText } from "@repo/definition/values";
import { button, form, formParts, hidden, html, notice } from "@repo/pages";

import { forVisitors, type SayToBuyers } from "../texts/index.ts";
import { type Field, fieldsOf, type Mistakes, type Typed } from "./answers.ts";
import { followCountry, ofCountry, showFields } from "./follow-country.ts";
import { textOf, type Difference, type Quote } from "./quote.ts";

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

const tell = (difference: Difference, say: SayToBuyers, currency: string) => {
  switch (difference.is) {
    case "gone":
      return say("gone", { thing: difference.title });
    case "sold_out":
      return say("soldOut", { thing: difference.title });
    case "fewer":
      return say("fewer", { thing: difference.title, count: difference.count });
    case "price":
      return say("price", {
        thing: difference.title,
        from: { minorUnits: difference.from, currency },
        to: { minorUnits: difference.to, currency },
      });
  }
};

const nameOfCountry = (country: string, { locale }: Reader) =>
  new Intl.DisplayNames(locale, { type: "region" }).of(country) ?? country;

/** What is in the order and what it costs, before the delivery. */
const sums = (
  { things, code, subtotal, discount }: Quote,
  say: SayToBuyers,
  money: (minorUnits: number) => string,
) =>
  html`<dl class="sums">
    ${things.map(
      (thing) =>
        html`<div>
          <dt>${describeThing(thing)}</dt>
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
    <div class="total">
      <dt>${say("beforeDelivery")}</dt>
      <dd>${money(subtotal - discount)}</dd>
    </div>
  </dl>`;

const deliveries = (
  { quote, typed, mistakes, language }: Shown,
  say: SayToBuyers,
  money: (minorUnits: number) => string,
) => {
  const ways = quote.deliveries;
  if (!ways.length)
    return notice(say("none", { country: nameOfCountry(quote.country, language) }), true);
  // With one way there is nothing to choose.
  const chosen = ways.length === 1 ? ways[0]?.id : typed.delivery;
  return html`<fieldset class="field">
    <legend>${say("delivery")}</legend>
    ${ways.map(
      ({ id, name, help, price }, index) =>
        html`<label class="check"
          ><input
            type="radio"
            name="delivery"
            value="${id}"
            ${index === 0 && html`id="field-delivery"`}
            ${id === chosen && html`checked`}
          />
          <span
            >${name}, <strong>${price === 0 ? say("free") : money(price)}</strong>${
              help && html`<span class="help"><br />${help}</span>`
            }</span
          ></label
        >`,
    )}
    ${mistakes.delivery !== undefined && html`<p class="wrong">${mistakes.delivery}</p>`}
  </fieldset>`;
};

/** The page for the address and the delivery. */
export function checkoutForm(shown: Shown) {
  const { path, back, quote, countries, language, place, typed, mistakes } = shown;
  const { codeProblem, trouble } = shown;
  const say = forVisitors.in(language);
  const parts = formParts(language);
  const money = (minorUnits: number) => moneyText(minorUnits, quote.currency, language.locale);
  const collects = quote.deliveries.some((way) => way.collects);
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
    ["delivery", say("delivery")],
    ...place.rows.flat().map((part) => [part, place.labels[part]] as const),
  ];
  const wrong = labels.flatMap(([name, label]) => {
    const error = mistakes[name];
    return error === undefined ? [] : [{ name, label, error }];
  });

  return {
    title: say("title"),
    wide: true,
    ...(countries.length > 1 && { script: followCountry }),
    body: html`<p class="lead">${say("lead")}</p>
      ${parts.mistakes(wrong)} ${trouble !== null && notice(trouble, true)}
      <div id="${ofCountry.sums}">
        ${quote.differences.map((difference) => notice(tell(difference, say, quote.currency)))}
        ${codeProblem !== null && notice(codeProblem)}
        <h2>${say("yourOrder")}</h2>
        ${sums(quote, say, money)}
      </div>
      ${form(
        { to: path },
        // Enter in a field presses the first button of a form.
        html`<button hidden></button>`,
        html`<div id="${ofCountry.seen}">
          ${hidden("seen", textOf(quote))}${hidden(fieldsOf, quote.country)}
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
          ${deliveries(shown, say, money)}
          ${
            quote.deliveries.length > 0 && [
              html`<h2>${say("address")}</h2>
                ${collects && html`<p>${say("addressOnly")}</p>`}`,
              place.rows.flat().map(ofPlace),
            ]
          }
          ${
            // With another country there may be a way.
            (quote.deliveries.length > 0 || countries.length > 1) && button(say("goOn"))
          }
        </div>`,
      )}
      <p class="help">${say("goOnWhy")}</p>
      <p class="others"><a href="${back}" target="_top">${say("back")}</a></p>`,
  };
}
