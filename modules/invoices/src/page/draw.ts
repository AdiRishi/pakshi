import { addressLines } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { Html, html } from "@repo/pages";
import { renderSVG } from "uqr";

import type { Document, DocumentLine, Registration, WhyNoTax } from "../contract/index.ts";
import { rulesOf } from "../rules/countries.ts";
import { taxTotal } from "../rules/taxes.ts";
import { placeInWords, titlesOf, withName, writing } from "./words.ts";

type Writing = ReturnType<typeof writing>;

/** A name with its value. Values keep their own direction between Arabic words. */
const fact = (label: string, value: string) =>
  html`<div>
    <dt>${label}</dt>
    <dd><bdi>${value}</bdi></dd>
  </div>`;

const lines = (all: readonly string[]) => all.map((line) => html`<span><bdi>${line}</bdi></span>`);

const party = ({ seller, buyer }: Document, { say }: Writing, { locale }: Reader) =>
  html` <section class="buyer">
    <h2>${say("to")}</h2>
    <address>
      <strong><bdi>${buyer.name}</bdi></strong
      >${buyer.place && lines(addressLines(buyer.place, locale))}
      ${buyer.taxNumber !== null && html`<span><bdi>${withName(seller.taxNumberName, buyer.taxNumber)}</bdi></span>`}
    </address>
  </section>`;

const head = (document: Document, write: Writing, reader: Reader) => {
  const { seller, number, issuedOn, suppliedOn, corrects, place } = document;
  const { say, day } = write;
  const { title, asInLaw } = titlesOf(document, reader);
  return html`<header>
      <div class="seller">
        <p class="name"><bdi>${seller.legalName}</bdi></p>
        <address>
          ${lines(addressLines(seller.place, reader.locale))}
          ${seller.taxNumber !== "" && html`<span><bdi>${withName(seller.taxNumberName, seller.taxNumber)}</bdi></span>`}
          ${seller.otherNumbers.map((one) => html`<span><bdi>${withName(one.name, one.number)}</bdi></span>`)}
        </address>
      </div>
      <div class="about">
        <h1>${title}${asInLaw !== null && html`<small lang="en" dir="ltr">${asInLaw}</small>`}</h1>
        <dl>
          ${fact(say("number"), number)} ${fact(say("issued"), day(issuedOn))}
          ${suppliedOn !== issuedOn && fact(say("supplied"), day(suppliedOn))}
          ${corrects.map((one) => fact(say("corrects"), say("correctsWhich", { number: one.number, day: day(one.issuedOn) })))}
          ${fact(say("place"), placeInWords(place, reader))}
        </dl>
      </div>
    </header>
    ${document.buyer.name !== "" && party(document, write, reader)}`;
};

function row(line: DocumentLine, hasDiscount: boolean, { say, amount, percent, count }: Writing) {
  const { title, detail, code, unit, quantity, unitNet, discount, net, taxes, gross } = line;
  const cell = (label: string, value: string, more: readonly string[] = []) =>
    html`<td data-label="${label}">
      <bdi>${value}</bdi>${more.map((one) => html`<small><bdi>${one}</bdi></small>`)}
    </td>`;
  const pieces = [count(quantity), unit].filter(Boolean).join(" ");
  const rates = taxes.map(({ name, rate }) => `${name} ${percent(rate)}`);
  return html`<tr>
    <th scope="row">
      <bdi>${title}</bdi>${detail !== "" && html`<small><bdi>${detail}</bdi></small>`}
      ${code !== null && html`<small>${say("code", { code })}</small>`}
    </th>
    ${
      quantity > 0
        ? [cell(say("quantity"), pieces), cell(say("price"), amount(unitNet))]
        : html`<td></td>
            <td></td>`
    }
    ${hasDiscount && cell(say("discount"), amount(discount))} ${cell(say("net"), amount(net))}
    ${cell(say("tax"), amount(taxTotal(taxes)), rates)} ${cell(say("gross"), amount(gross))}
  </tr>`;
}

function table(document: Document, write: Writing) {
  const { say } = write;
  const hasDiscount = document.lines.some(({ discount }) => discount > 0);
  const names = [
    say("quantity"),
    say("price"),
    ...(hasDiscount ? [say("discount")] : []),
    say("net"),
    say("tax"),
    say("gross"),
  ];
  return html`<table class="lines">
    <thead>
      <tr>
        <th scope="col">${say("what")}</th>
        ${names.map((name) => html`<th scope="col">${name}</th>`)}
      </tr>
    </thead>
    <tbody>
      ${document.lines.map((line) => row(line, hasDiscount, write))}
    </tbody>
  </table>`;
}

const totals = ({ net, taxes, gross }: Document, { say, amount, money, percent }: Writing) =>
  html` <dl class="totals">
    ${fact(say("allNet"), amount(net))}
    ${taxes.map(({ name, rate, taxable, amount: tax }) =>
      fact(say("taxOn", { name, rate: percent(rate), taxable: amount(taxable) }), amount(tax)),
    )}
    <div class="gross">
      <dt>${say("allGross")}</dt>
      <dd><bdi>${money(gross)}</bdi></dd>
    </div>
  </dl>`;

/** Why some of it has no tax, in the words that the law of the seller asks for. */
const reasons = (document: Document, { say }: Writing) => {
  const words = {
    export: say(rulesOf(document.seller.place.country).onExport),
    reverse_charge: say("why.reverseCharge"),
    exempt: say("why.exempt"),
    voucher: say("why.voucher"),
    not_registered: null,
  } satisfies { readonly [Why in WhyNoTax]: string | null };
  const all = new Set(document.lines.flatMap(({ noTax }) => noTax ?? []));
  return [...all].map((why) => words[why] !== null && html`<p>${words[why]}</p>`);
};

/** The square code holds what the tax office signed, so that anybody can check the document. */
const registered = ({ number, code }: Registration, { say }: Writing) =>
  html`<div class="registered">
    <div role="img" aria-label="${say("registeredCode")}">
      ${new Html(renderSVG(code, { border: 0 }))}
    </div>
    <p>${say("registered")}<br /><bdi class="code">${number}</bdi></p>
  </div>`;

/** One document, as it looks on paper. */
export function drawDocument(
  document: Document,
  registration: Registration | null,
  reader: Reader,
) {
  const write = writing(document, reader);
  const { footer } = document.seller;
  return html`<article>
    ${head(document, write, reader)} ${table(document, write)} ${totals(document, write)}
    <footer>
      ${reasons(document, write)} ${registration && registered(registration, write)}
      ${footer !== "" && html`<p class="own">${footer}</p>`}
    </footer>
  </article>`;
}
