import { moneyText } from "@repo/definition";
import { button, form, formParts, hidden, html, notice, type Language } from "@repo/pages";

import { needsPostcode, type Mistakes, type Typed } from "./answers.ts";
import { nameOfThing } from "./pay.ts";
import { textOf, type Difference, type Quote } from "./quote.ts";
import { checkoutWords } from "./words.ts";

export interface Shown {
  readonly path: string;
  readonly back: string;
  readonly quote: Quote;
  /** Where the site delivers. */
  readonly countries: readonly string[];
  readonly language: Language;
  readonly typed: Typed;
  readonly mistakes: Mistakes;
  /** What is wrong with the code in the cart. */
  readonly codeProblem: string | null;
  readonly trouble: string | null;
}

type Say = (typeof checkoutWords)["en"];

const tell = (difference: Difference, say: Say, money: (minor: number) => string) => {
  switch (difference.is) {
    case "gone":
      return say.gone(difference.title);
    case "sold_out":
      return say.soldOut(difference.title);
    case "fewer":
      return say.fewer(difference.title, difference.count);
    case "price":
      return say.price(difference.title, money(difference.from), money(difference.to));
  }
};

const nameOfCountry = (country: string, { tag }: Language) =>
  new Intl.DisplayNames(tag, { type: "region" }).of(country) ?? country;

/** What is in the order and what it costs, before the delivery. */
const sums = (
  { things, code, goods, discount }: Quote,
  say: Say,
  money: (minor: number) => string,
) =>
  html`<dl class="sums">
    ${things.map(
      (thing) =>
        html`<div>
          <dt>${nameOfThing(thing)}</dt>
          <dd>${money(thing.price * thing.quantity)}</dd>
        </div>`,
    )}
    ${
      code.takes &&
      html`<div>
        <dt>${say.discount(code.name)}</dt>
        <dd>${money(-discount)}</dd>
      </div>`
    }
    <div class="total">
      <dt>${say.beforeDelivery}</dt>
      <dd>${money(goods - discount)}</dd>
    </div>
  </dl>`;

const deliveries = (
  { quote, typed, mistakes, language }: Shown,
  say: Say,
  money: (minor: number) => string,
) => {
  const ways = quote.deliveries;
  if (!ways.length)
    return notice(`${say.none(nameOfCountry(quote.country, language))} ${say.noneWhy}`, true);
  // With one way there is nothing to choose.
  const chosen = ways.length === 1 ? ways[0]?.id : typed.delivery;
  return html`<fieldset class="field">
    <legend>${say.delivery}</legend>
    ${ways.map(
      ({ id, name, help, price }) =>
        html`<label class="check"
          ><input type="radio" name="delivery" value="${id}" ${id === chosen && html`checked`} />
          <span
            >${name}, <strong>${price === 0 ? say.free : money(price)}</strong>${
              help && html`<span class="help"><br />${help}</span>`
            }</span
          ></label
        >`,
    )}
    ${mistakes.delivery !== undefined && html`<p class="wrong">${mistakes.delivery}</p>`}
  </fieldset>`;
};

/** The options of a country can be others, so the page is made again. It also works without this. */
const followCountry = `
const country = document.getElementById("field-country");
country?.addEventListener("change", () => {
  document.getElementById("looks").value = "yes";
  country.form.submit();
});`;

/** The page for the address and the delivery. */
export function checkoutForm(shown: Shown) {
  const { path, back, quote, countries, language, typed, mistakes, codeProblem, trouble } = shown;
  const say = checkoutWords[language.texts];
  const { input } = formParts(language.texts);
  const money = (minor: number) => moneyText(minor, quote.currency, language.tag);
  const collects = quote.deliveries.some((way) => way.collects);
  const part = (
    name: "name" | "phone" | "line1" | "line2" | "city" | "region" | "postcode",
    autocomplete: string,
    more: { readonly optional?: boolean; readonly help?: string } = {},
  ) =>
    input({
      name,
      label: say[name],
      value: typed[name],
      error: mistakes[name],
      attributes: { autocomplete, ...(name === "phone" && { type: "tel" }) },
      ...more,
    });
  const chooseCountry = html`<div class="field">
    <label for="field-country">${say.country}</label>
    <select id="field-country" name="country" autocomplete="country">
      ${countries.map(
        (one) =>
          html`<option value="${one}" ${one === quote.country && html`selected`}>
            ${nameOfCountry(one, language)}
          </option>`,
      )}
    </select>
  </div>`;

  return {
    title: say.title,
    wide: true,
    ...(countries.length > 1 && { script: followCountry }),
    body: html`<h1>${say.title}</h1>
      <p class="lead">${say.lead}</p>
      ${trouble !== null && notice(trouble, true)}
      ${quote.differences.map((difference) => notice(tell(difference, say, money)))}
      ${codeProblem !== null && notice(codeProblem)}
      <h2>${say.yourOrder}</h2>
      ${sums(quote, say, money)}
      ${form(
        { to: path },
        hidden("seen", textOf(quote)),
        html`<input type="hidden" id="looks" name="looks" value="" />`,
        input({
          name: "email",
          label: say.email,
          help: say.emailHelp,
          value: typed.email,
          error: mistakes.email,
          attributes: { type: "email", autocomplete: "email", inputmode: "email" },
        }),
        part("name", "name"),
        part("phone", "tel", { optional: true, help: say.phoneHelp }),
        countries.length > 1 ? chooseCountry : hidden("country", quote.country),
        deliveries(shown, say, money),
        quote.deliveries.length > 0 && [
          html`<h2>${say.address}</h2>
            ${collects && html`<p class="help">${say.addressOnly}</p>`}`,
          part("line1", "address-line1", { optional: collects }),
          part("line2", "address-line2", { optional: true }),
          part("city", "address-level2", { optional: collects }),
          part("region", "address-level1", { optional: true }),
          part("postcode", "postal-code", {
            optional: collects || !needsPostcode(quote.country),
          }),
        ],
        // With another country there may be a way.
        (quote.deliveries.length > 0 || countries.length > 1) && button(say.goOn),
      )}
      <p class="help">${say.goOnWhy}</p>
      <p class="others"><a href="${back}" target="_top">${say.back}</a></p>`,
  };
}
