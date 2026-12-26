import type { Reader } from "@repo/definition/texts";
import { describeThing, moneyText } from "@repo/definition/values";
import type { WireMoney } from "@repo/definition/wire";
import { Call, readerFor } from "@repo/module/runtime";
import { html, notice, pageRoutes, type PageRoute, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { OpenedOrder } from "../contract/index.ts";
import { forVisitors, type SayToBuyers } from "../texts/index.ts";
import { describeOrder, orderOfLink } from "./open.ts";

/** What matters now: the heading, and a sentence below it if there is more to say. */
function newsIn(
  order: OpenedOrder,
  say: SayToBuyers,
  timeZone: string,
): readonly [string, string?] {
  const { status, number, buyerName, toPay, collect, parcels, total, refunded, goingBack } = order;
  const sentAt = parcels.at(-1)?.sentAt;
  const back = refunded.$money[0] + goingBack.$money[0];
  switch (status) {
    case "cancelled":
      return [say("mail.unpaidHeading")];
    case "unpaid":
      return toPay ? [say("page.toPay", { number })] : [say("page.paying"), say("page.payingWhy")];
    case "part_sent":
      return [say("page.partSent")];
    case "sent":
      return [
        sentAt
          ? say("page.sent", { day: { day: Date.parse(sentAt.$date), timeZone } })
          : say("mail.sentHeading"),
      ];
    case "collected":
      return [say("page.collected")];
    case "paid":
      if (back > 0 && back >= total.$money[0]) return [say("order", { number })];
      if (collect?.isReady) return [say("mail.readyHeading")];
      return [
        say("page.thanks", { name: buyerName ?? "" }),
        say(collect ? "page.thanksCollect" : "page.thanksWhy", { number }),
      ];
  }
}

function orderPage(order: OpenedOrder, language: Reader, timeZone: string) {
  const say = forVisitors.in(language);
  const money = ({ $money: [amount, currency] }: WireMoney) =>
    moneyText(amount, currency, language.locale);
  const { number, status, lines, discount, delivery, total, refunded, goingBack } = order;
  const { toPay, collect, address, parcels, leftOut } = order;
  const isInParts = status === "part_sent" || parcels.length > 1;
  const waiting = lines.flatMap((line) => {
    const quantity = line.quantity - line.cancelled - line.sent;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  const listed = (things: readonly Parameters<typeof describeThing>[0][]) =>
    html`<ul>
      ${things.map((thing) => html`<li>${describeThing(thing)}</li>`)}
    </ul>`;
  const [title, why] = newsIn(order, say, timeZone);
  const isPaying = status === "unpaid" && !toPay;
  const row = (name: string, amount: string) =>
    html`<div>
      <dt>${name}</dt>
      <dd>${amount}</dd>
    </div>`;
  const named = (thing: string) =>
    discount ? say("withCode", { thing, code: discount.code }) : thing;
  const place = collect?.place.split("\n") ?? address?.lines;
  return {
    title,
    // The money can come at any moment, and nobody has to press anything for that.
    ...(isPaying && { refreshAfter: 60 }),
    body: html`${why !== undefined && html`<p class="lead">${why}</p>`}
      ${toPay && html`<p><a class="button" href="${toPay.url}">${say("pay", { amount: money(toPay.amount) })}</a></p>`}
      ${parcels.map(
        ({ number: place, things, tracking, trackingUrl }) =>
          html`${
            isInParts &&
            html`<h2>${say("page.parcel", { number: String(place) })}</h2>
              ${listed(things)}`
          }
          ${trackingUrl !== null && html`<p><a class="button" href="${trackingUrl}">${say("mail.track")}</a></p>`}
          ${tracking !== null && html`<p>${say("mail.tracking")}: <bdi>${tracking}</bdi></p>`}`,
      )}
      ${
        status === "part_sent" &&
        html`<p>${say("mail.later")}</p>
          ${listed(waiting)}`
      }
      <h2>${title === say("order", { number }) ? say("yourOrder") : say("order", { number })}</h2>
      <dl class="sums">
        ${lines.map(
          (line) =>
            html`<div>
              <dt>
                ${named(describeThing(line))}${
                  line.cancelled > 0 &&
                  status !== "cancelled" &&
                  html`<span class="help"
                    ><br />${say("page.cancelled", { count: line.cancelled })}</span
                  >`
                }${
                  line.returned > 0 &&
                  html`<span class="help"
                    ><br />${say("page.returned", { count: line.returned })}</span
                  >`
                }
              </dt>
              <dd>${money(line.total)}</dd>
            </div>`,
        )}
        ${row(say("forDelivery"), delivery.$money[0] === 0 ? say("free") : money(delivery))}
        <div class="total">
          <dt>${say("total")}</dt>
          <dd>${money(total)}</dd>
        </div>
        ${refunded.$money[0] > 0 && row(say("page.refunded"), money(refunded))}
        ${goingBack.$money[0] > 0 && row(say("page.goingBack"), money(goingBack))}
      </dl>
      ${
        place &&
        status !== "cancelled" &&
        html`<h2>${say(collect ? "mail.at" : "mail.to")}</h2>
          <p>${place.map((line, index) => html`${index > 0 && html`<br />`}${line}`)}</p>`
      }
      ${
        leftOut &&
        html`<p>${say("page.leftOut")}</p>
          ${leftOut.signInUrl !== null && html`<p><a class="button second" href="${leftOut.signInUrl}">${say("page.signIn")}</a></p>`}`
      }
      <p class="others"><a href="/">${say("page.shop")}</a></p>`,
  };
}

const showOrder = Effect.fnUntraced(function* (asked: Visit) {
  const order = yield* orderOfLink(asked.params["link"] ?? "");
  if (!order) {
    const say = forVisitors.in(asked.language);
    return yield* show(asked, { title: say("lost"), status: 404, body: notice(say("page.gone")) });
  }
  const { timeZone } = (yield* Call).release.definition;
  const language = order.follows_browser ? asked.language : yield* readerFor(order.language);
  return yield* show(
    { ...asked, language },
    orderPage(yield* describeOrder(order), language, timeZone),
  );
});

/** Pakshi's own page of an order, for the thanks and for everything that comes later. */
export const orderRoutes = pageRoutes([
  {
    method: "GET",
    path: "/pakshi/order/:link",
    answer: (visit) => Effect.orDie(showOrder(visit)),
  },
] satisfies readonly PageRoute<Effect.Services<ReturnType<typeof showOrder>>>[]);
