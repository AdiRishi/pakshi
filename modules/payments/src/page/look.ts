import type { Reader } from "@repo/definition/texts";
import { signInPage } from "@repo/definition/wire";
import { Call, readerFor, tell } from "@repo/module/runtime";
import { notice, html, inLanguage, leave, show, type Html, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { orderMoney } from "../contract/orders.ts";
import { dateText, moneyText } from "../money-text.ts";
import { refundsFor } from "../reading/refunds.ts";
import { siteAddress, siteTimeZone } from "../site.ts";
import { onSite, returnUrl } from "../starting/addresses.ts";
import { forVisitors } from "../texts/index.ts";

/** The language that a payment or a subscription has, unless the site no longer has it. */
export const readerIn = Effect.fnUntraced(function* (tag: string, otherwise: Reader) {
  const { languages } = (yield* Call).release.definition;
  return languages.includes(tag) ? yield* readerFor(tag) : otherwise;
});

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

export const paymentHistory = Effect.fnUntraced(function* (
  payments: readonly Payment[],
  { say, money, date }: Effect.Success<ReturnType<typeof writingFor>>,
  showTitle: boolean,
) {
  const totals = yield* refundsFor(payments);
  return payments.map((payment) => {
    const { title, amount, currency, paidAt, createdAt, state } = payment;
    const { confirmed, goingBack } = totals(payment);
    return html`<p>
      ${date(paidAt ?? createdAt)}:
      ${showTitle && `${title}, `}<strong>${money(amount, currency)}</strong>${
        state === "processing" && `, ${say("processing")}`
      }${confirmed > 0 && `, ${say("refunded", { amount: money(confirmed, currency) })}`}${
        goingBack > 0 && `, ${say("refundPending", { amount: money(goingBack, currency) })}`
      }
    </p>`;
  });
});

/** Several things in a sentence, such as `"Coast" and "Fens"`. */
export const named = (things: readonly { readonly title: string }[]) => ({
  all: things.map(({ title }) => forVisitors.said("named", { name: title })),
});

/** The page for signing in, which leads back to `returnTo`. */
export const signInFor = Effect.fnUntraced(function* (visit: Visit, returnTo: string) {
  const { pages, accounts } = (yield* Call).release.definition;
  const own = visit.framed && accounts?.join !== "app" ? undefined : pages.signIn;
  const url = new URL(own ?? signInPage, visit.url);
  url.searchParams.set("returnTo", returnTo);
  return (yield* inLanguage(url, visit.language.tag)).href;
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

/** Totals which the shop permits anyone with this payment link to see. */
export const instalmentsFor = Effect.fnUntraced(function* ({ goods, id }: Payment) {
  if (goods === null) return null;
  const [terms] = yield* tell(orderMoney, "instalments", { order: goods, payment: id });
  return terms ?? null;
});

export const reservationFor = Effect.fnUntraced(function* ({ goods, id, bill }: Payment) {
  if (goods === null || bill !== null) return null;
  const [reservation] = yield* tell(orderMoney, "reservation", { order: goods, payment: id });
  return reservation ?? null;
});
