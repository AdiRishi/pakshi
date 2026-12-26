import type { Reader } from "@repo/definition/texts";
import { readerFor } from "@repo/module/runtime";
import { notice, html, leave, show, type Html, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { dateText, moneyText } from "../money-text.ts";
import { siteAddress, siteTimeZone } from "../site.ts";
import { onSite, returnUrl } from "../starting/addresses.ts";
import { forVisitors } from "../texts/index.ts";

/** An order has its language already. Anything else is paid in that of the browser. */
export const languageOf = (payment: Payment | null, ofBrowser: Reader) =>
  payment === null || payment.goods === null
    ? Effect.succeed(ofBrowser)
    : readerFor(payment.language);

/** How amounts, dates and texts are written for one visitor. */
export const writingFor = Effect.fnUntraced(function* ({ language }: Pick<Visit, "language">) {
  const timeZone = yield* siteTimeZone;
  return {
    say: forVisitors.in(language),
    money: (minorUnits: number, currency: string) =>
      moneyText({ minorUnits, currency }, language.locale),
    date: (time: number) => dateText(time, language.locale, timeZone),
  };
});

/** Several things in a sentence, such as `"Coast" and "Fens"`. */
export const named = (things: readonly { readonly title: string }[]) => ({
  all: things.map(({ title }) => forVisitors.said("named", { name: title })),
});

export const message = (
  visit: Visit,
  title: string,
  why: string,
  { status = 200, more }: { readonly status?: number; readonly more?: Html } = {},
) =>
  show(visit, {
    title,
    status,
    body: html`<p class="lead">${why}</p>
      ${more}`,
  });

/** On to the site's page for people who paid. */
export const toReturn = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  return yield* leave(visit, new URL(yield* returnUrl(payment.returnTo, payment)));
});
/** Back to where they were before they went to pay. */
export const cameFrom = Effect.fnUntraced(function* ({ cameFrom: path }: Payment) {
  return onSite(path, yield* siteAddress);
});

export const trouble = (text: string) => notice(text, true);
