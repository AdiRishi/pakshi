import type { Reader, Value } from "@repo/definition/texts";
import { describeThing, moneyText } from "@repo/definition/values";
import type { WireDate, WireMoney } from "@repo/definition/wire";
import { Call, readerFor } from "@repo/module/runtime";
import { html, notice, pageRoutes, type PageRoute, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { OpenedOrder } from "../contract/index.ts";
import { stockNotices } from "../orders/stock-notice.ts";
import { forVisitors, type SayToBuyers } from "../texts/index.ts";
import { describeOrder, orderOfLink } from "./open.ts";

type Parcel = OpenedOrder["parcels"][number];

/** What matters now: the heading, and a sentence below it if there is more to say. */
function newsIn(
  order: OpenedOrder,
  say: SayToBuyers,
  dayOf: (date: WireDate) => { readonly day: Value },
): readonly [string, string?] {
  const { news, number, buyerName, collect, parcels } = order;
  const last = parcels.findLast(({ state }) => state === "sent");
  switch (news) {
    case "to_pay":
      return [say("page.toPay", { number })];
    case "held":
      return [say("page.held")];
    case "paying":
      return [say("page.paying"), say("page.payingWhy")];
    case "thanks":
      return [
        say("page.thanks", { name: buyerName ?? "" }),
        say(collect ? "page.thanksCollect" : "page.thanksWhy", { number }),
      ];
    case "placed":
      return [say("page.thanks", { name: buyerName ?? "" }), say("page.placedWhy", { number })];
    case "ready":
      return [say("mail.readyHeading")];
    case "part_sent":
      return [say("page.partSent")];
    case "sent":
      return [last ? say("page.sent", dayOf(last.sentAt)) : say("mail.sentHeading")];
    case "part_arrived":
      return [say("page.partArrived")];
    case "arrived":
      return [say("page.arrived")];
    case "not_arrived":
      return [say("page.notArrived"), say("page.notArrivedWhy")];
    case "again":
      return [say("page.again"), say("page.againWhy")];
    case "collected":
      return [say("page.collected")];
    case "cancelled":
      return [say("mail.unpaidHeading")];
    case "nothing":
      return [say("order", { number })];
  }
}

function orderPage(order: OpenedOrder, language: Reader, timeZone: string) {
  const say = forVisitors.in(language);
  const money = ({ $money: [amount, currency] }: WireMoney) =>
    moneyText(amount, currency, language.locale);
  const { number, status, lines, discount, delivery, fee, total, refunded, goingBack, due } = order;
  const { toPay, toCome, collect, address, parcels, leftOut } = order;
  const isInParts = status === "part_sent" || parcels.length > 1;
  const listed = (things: readonly Parameters<typeof describeThing>[0][]) =>
    html`<ul>
      ${things.map((thing) => html`<li>${describeThing(thing)}</li>`)}
    </ul>`;
  const dayOf = ({ $date }: WireDate) => ({ day: { day: Date.parse($date), timeZone } });
  const aboutParcel = (parcel: Parcel) => {
    const { number: place, things, tracking, trackingUrl, state, reportedAt, isUndecided } = parcel;
    const isComing = state === "sent" || state === "refused";
    const didntArrive = state === "refused" || state === "back" || state === "lost";
    const isKnown = state === "refused" || isUndecided;
    return html`${
      isInParts &&
      html`<h2>${say("page.parcel", { number: String(place) })}</h2>
        ${listed(things)}`
    }
    ${state === "delivered" && reportedAt && html`<p>${say("page.arrivedOn", dayOf(reportedAt))}</p>`}
    ${
      isInParts &&
      didntArrive &&
      html`<p>${say("page.parcelNotArrived")} ${isKnown && say("page.notArrivedWhy")}</p>`
    }
    ${isComing && trackingUrl !== null && html`<p><a class="button" href="${trackingUrl}">${say("mail.track")}</a></p>`}
    ${tracking !== null && html`<p>${say("mail.tracking")}: <bdi>${tracking}</bdi></p>`}`;
  };
  const [title, why] = newsIn(order, say, dayOf);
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
    ...(order.news === "paying" && { refreshAfter: 60 }),
    body: html`${why !== undefined && html`<p class="lead">${why}</p>`}
      ${lines.flatMap((line) => stockNotices(line, say).map((text) => notice(text)))}
      ${toPay && html`<p><a class="button" href="${toPay.url}">${say("pay", { amount: money(toPay.amount) })}</a></p>`}
      ${due && due.$money[0] > 0 && html`<p>${say("mail.toPay")}: <strong>${money(due)}</strong></p>`}
      ${parcels.map(aboutParcel)}
      ${
        status === "part_sent" &&
        html`<p>${say("mail.later")}</p>
          ${listed(toCome)}`
      }
      <h2>${order.news === "nothing" ? say("yourOrder") : say("order", { number })}</h2>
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
        ${fee && row(say("cash"), money(fee))}
        <div class="total">
          <dt>${say("total")}</dt>
          <dd>${money(total)}</dd>
        </div>
        ${refunded.$money[0] > 0 && row(say("page.refunded"), money(refunded))}
        ${goingBack.$money[0] > 0 && row(say("page.goingBack"), money(goingBack))}
      </dl>
      ${order.documents.map(
        ({ kind, number, url }) =>
          html`<p>
            <a href="${url}"
              >${say(kind === "invoice" ? "page.invoice" : "page.credit", { number })}</a
            >
          </p>`,
      )}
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
