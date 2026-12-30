import { Html, html } from "@repo/pages";
import { renderSVG } from "uqr";

import type { Registration } from "../contract/index.ts";
import type { Written } from "./written.ts";

/** A name with its value. Values keep their own direction between Arabic words. */
const fact = ([label, value]: Written["facts"][number]) =>
  html`<div>
    <dt>${label}</dt>
    <dd><bdi>${value}</bdi></dd>
  </div>`;

const lines = (all: readonly string[]) => all.map((line) => html`<span><bdi>${line}</bdi></span>`);

const head = ({ title, asInLaw, seller, facts, buyer }: Written) =>
  html`<header>
      <div class="seller">
        <p class="name"><bdi>${seller.name}</bdi></p>
        <address>${lines(seller.lines)}</address>
      </div>
      <div class="about">
        <h1>${title}${asInLaw !== null && html`<small lang="en" dir="ltr">${asInLaw}</small>`}</h1>
        <dl>${facts.map(fact)}</dl>
      </div>
    </header>
    ${
      buyer &&
      html`<section class="buyer">
        <h2>${buyer.label}</h2>
        <address>
          <strong><bdi>${buyer.name}</bdi></strong
          >${lines(buyer.lines)}
        </address>
      </section>`
    }`;

const table = ({ columns: [what = "", ...columns], rows }: Written) =>
  html`<table class="lines">
    <thead>
      <tr>
        <th scope="col">${what}</th>
        ${columns.map((name) => html`<th scope="col">${name}</th>`)}
      </tr>
    </thead>
    <tbody>
      ${rows.map(
        ({ title, details, cells }) =>
          html`<tr>
            <th scope="row">
              <bdi>${title}</bdi>${details.map((one) => html`<small><bdi>${one}</bdi></small>`)}
            </th>
            ${cells.map((cell, index) =>
              cell
                ? html`<td data-label="${columns[index] ?? ""}">
                    <bdi>${cell.value}</bdi
                    >${cell.more.map((one) => html`<small><bdi>${one}</bdi></small>`)}
                  </td>`
                : html`<td></td>`,
            )}
          </tr>`,
      )}
    </tbody>
  </table>`;

const totals = ({ totals: all, gross: [label, value] }: Written) =>
  html` <dl class="totals">
    ${all.map(fact)}
    <div class="gross">
      <dt>${label}</dt>
      <dd><bdi>${value}</bdi></dd>
    </div>
  </dl>`;

/** The square code holds what the tax office signed, so that anybody can check the document. */
const registered = ({ number, code }: Registration, words: Written["registered"]) =>
  html`<div class="registered">
    ${code && html`<div role="img" aria-label="${words.code}">${new Html(renderSVG(code, { border: 0 }))}</div>`}
    <p>${words.label}<br /><bdi class="code">${number}</bdi></p>
  </div>`;

/** One document, as it looks on paper. */
export const drawDocument = (written: Written, registration: Registration | null) =>
  html`<article>
    ${head(written)} ${table(written)} ${totals(written)}
    <footer>
      ${written.reasons.map((why) => html`<p>${why}</p>`)}
      ${registration && registered(registration, written.registered)}
      ${written.footer !== "" && html`<p class="own">${written.footer}</p>`}
    </footer>
  </article>`;
