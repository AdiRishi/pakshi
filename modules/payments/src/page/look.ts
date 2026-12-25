import { notice, html, leave, show, type Html, type Visit } from "@repo/pages";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { dateText, moneyText } from "../money-text.ts";
import { siteAddress } from "../providers.ts";
import { onSite, returnUrl } from "../starting/addresses.ts";
import { words } from "./page-words.ts";

/** How amounts, dates and texts are written for one visitor. */
export const writingFor = Effect.fnUntraced(function* ({ language }: Visit) {
  const { timeZone } = (yield* Call).release.definition;
  return {
    say: words[language.texts],
    money: (minor: number, currency: string) => moneyText({ minor, currency }, language.tag),
    date: (time: number) => dateText(time, language.tag, timeZone),
  };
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
    body: html`<h1>${title}</h1>
      <p class="lead">${why}</p>
      ${more}`,
  });

/** On to the site's page for people who paid. */
export const toReturn = Effect.fnUntraced(function* (visit: Visit, payment: Payment) {
  return yield* leave(visit, new URL(yield* returnUrl(payment.returnTo, payment.id)));
});
/** Back to where they were before they went to pay. */
export const cameFrom = Effect.fnUntraced(function* ({ cameFrom: path }: Payment) {
  return onSite(path, yield* siteAddress);
});

export const trouble = (text: string) => notice(text, true);
