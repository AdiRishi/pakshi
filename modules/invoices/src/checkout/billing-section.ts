import type { CountryFields, PlaceForm } from "@repo/addresses";
import { countries } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { attributes, formParts, hidden, html } from "@repo/pages";

import type { BusinessBuyer } from "../contract/index.ts";
import { forVisitors } from "../texts/index.ts";
import { billingFieldsOf, type BillingMistakes, billingPlace, numbersOf } from "./billing.ts";
import { placeInputs } from "./place-inputs.ts";

/** The part of the page with the fields of a company, by its ID. */
const ofCompany = "company-fields";
/** The buttons for a browser without scripts. */
const showCompany = "show-company";

export const companyFields: CountryFields = {
  country: "billingCountry",
  choice: "forCompany",
  button: showCompany,
  looks: "billing",
  parts: [ofCompany],
  region: "billingRegion",
  postcode: "billingPostcode",
  numbers: "billingNumber",
};

interface Look {
  readonly language: Reader;
  readonly billTo: PlaceForm | null;
  readonly typed: { readonly billing: typeof BusinessBuyer.Type | null };
  readonly mistakes: BillingMistakes;
}

export const showCountryFields = forVisitors.said("showFields");

/** The fields of a company by name, for the mistakes at the top of the page. */
export function companyLabels({ billTo, language }: Look) {
  if (!billTo) return [];
  const say = forVisitors.in(language);
  return [
    ["companyName", say("companyName")] as const,
    ...billTo.rows
      .flat()
      .map(
        (part) => [billingPlace[part], say("ofBilling", { field: billTo.labels[part] })] as const,
      ),
    ...numbersOf(billTo.country).map(({ field, name }) => [field, name] as const),
  ];
}

/** Whether the invoice is for a company, and only then its name, its address and its registrations. */
export function billingSection({ billTo, typed: { billing }, mistakes, language }: Look) {
  const say = forVisitors.in(language);
  const { checkbox, input } = formParts(language);
  const company = billTo && billing && { billTo, billing };
  /** For a browser without scripts. */
  const show = (words: string) =>
    html`<p id="${showCompany}">
      <button class="second" name="looks" value="billing">${words}</button>
    </p>`;
  const fields = ({ billTo: place, billing }: NonNullable<typeof company>) => {
    const known = billing.taxNumber
      ? [billing.taxNumber, ...billing.otherNumbers]
      : billing.otherNumbers;
    const { compare } = new Intl.Collator(language.locale);
    const names = new Intl.DisplayNames(language.locale, { type: "region" });
    const choices = countries
      .map((value) => ({ value, label: names.of(value) ?? value }))
      .toSorted((one, other) => compare(one.label, other.label));
    return html`<fieldset class="field">
      <legend>${say("company")}</legend>
      ${input({
        name: "companyName",
        label: say("companyName"),
        value: billing.name,
        error: mistakes.companyName,
        attributes: { autocomplete: "billing organization" },
      })}
      <div class="field">
        <label for="field-billingCountry">${say("billingCountry")}</label>
        <select id="field-billingCountry" name="billingCountry" autocomplete="billing country">
          ${choices.map(
            ({ value, label }) =>
              html`<option${attributes({ value, selected: value === place.country })}>${label}</option>`,
          )}
        </select>
        ${show(say("showFields"))}
      </div>
      ${placeInputs(place, language, {
        kind: "billing",
        nameOf: (part) => billingPlace[part],
        valueOf: (part) => billing.place[part],
        mistakeOf: (part) => mistakes[billingPlace[part]],
      })}
      ${numbersOf(place.country).map(({ name, example, isNeeded, field }) =>
        input({
          name: field,
          label: name,
          help: example === null ? undefined : say("numberExample", { example }),
          value: known.find((one) => one.name === name)?.number ?? "",
          error: mistakes[field],
          optional: !isNeeded,
          attributes: { autocomplete: "off" },
        }),
      )}
    </fieldset>`;
  };
  return html`<section>
    <h2>${say("invoice")}</h2>
    ${checkbox({
      name: "forCompany",
      label: say("forCompany"),
      help: say("forCompanyHelp"),
      checked: company !== null,
      // A browser that ticks it again after a reload would do so without the fields.
      attributes: { autocomplete: "off" },
    })}
    ${!company && show(say("showCompany"))}
    <div id="${ofCompany}">
      ${hidden(billingFieldsOf, company ? company.billTo.country : "")}
      ${company && fields(company)}
    </div>
  </section>`;
}
