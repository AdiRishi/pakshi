import { moneyText } from "@repo/definition/numbers";
import type { Reader, Value } from "@repo/definition/texts";
import { epochMillis, momentText, zoned } from "@repo/definition/time";
import { describeThing } from "@repo/definition/values";
import type { WireDate, WireMoney } from "@repo/definition/wire";
import { Call, readerFor } from "@repo/module/runtime";
import {
  button,
  form,
  goOn,
  hidden,
  html,
  notice,
  pageRoutes,
  type PageRoute,
  show,
  type Visit,
} from "@repo/pages";
import { checkPayment } from "@repo/payments";
import * as Effect from "effect/Effect";

import { buyerStyles } from "../buyer-styles.ts";
import type { OpenedOrder } from "../contract/index.ts";
import { fundingOf } from "../orders/funding.ts";
import { isStranded } from "../orders/parcels.ts";
import { stockNotices } from "../orders/stock-notice.ts";
import { respondToEdit } from "../staff/edits.ts";
import { forVisitors, type SayToBuyers } from "../texts/index.ts";
import { buyerRequest, describeOrder, orderOfLink } from "./open.ts";
import { returnForms, submittedReturn } from "./returns.ts";
import { builtInOrderUrl, orderUrl } from "./url.ts";

type Parcel = OpenedOrder["parcels"][number];

/** What matters now: the heading, and a sentence below it if there is more to say. */
function newsIn(
  order: OpenedOrder,
  say: SayToBuyers,
  dayOf: (date: WireDate) => { readonly day: Value },
): readonly [string, string?] {
  const { news, number, buyerName, collect, parcels } = order;
  if (news === "held") return [say("page.held")];
  if (order.checking.$money[0] > 0) return [say("page.paying"), say("page.payingWhy")];
  if (order.declined) return [say("page.declined")];
  if (order.deposit && order.paid.$money[0] > 0 && order.toPay)
    return [say("page.thanks", { name: buyerName ?? "" })];
  const last = parcels.findLast(({ state }) => state === "sent");
  switch (news) {
    case "to_pay":
      return [say("page.toPay", { number })];
    case "paying":
      return [say("page.paying"), say("page.payingWhy")];
    case "thanks":
      return [
        say("page.thanks", { name: buyerName ?? "" }),
        say(
          order.total.$money[0] === 0
            ? "receipt.free"
            : collect
              ? "page.thanksCollect"
              : "page.thanksWhy",
          { number },
        ),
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

function orderPage(
  order: OpenedOrder,
  language: Reader,
  timeZone: string,
  path: string,
  invalid: boolean,
) {
  const say = forVisitors.in(language);
  const money = ({ $money: [amount, currency] }: WireMoney) =>
    moneyText(amount, currency, language.locale);
  const { number, status, lines, discount, delivery, fee, total, refunded, goingBack, due } = order;
  const { toPay, toCome, collect, address, parcels, leftOut } = order;
  const stamp = new Intl.DateTimeFormat(language.locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const time = ({ $date }: WireDate) =>
    html`<time datetime="${$date}">${stamp.format(new Date($date))}</time>`;
  const listed = (things: readonly Parameters<typeof describeThing>[0][]) =>
    html`<ul>
      ${things.map((thing) => html`<li>${describeThing(thing)}</li>`)}
    </ul>`;
  const dayOf = ({ $date }: WireDate) => ({ day: { day: epochMillis($date), timeZone } });
  const aboutParcel = (parcel: Parcel) => {
    const { number: place, things, tracking, trackingUrl, courier, state, history } = parcel;
    const isComing = state === "sent" || state === "refused";
    return html`<section class="shipment">
      <h2>
        ${say("page.parcel", { number: String(place) })}<span>${say(`delivery.${state}`)}</span>
      </h2>
      ${listed(things)}
      ${(courier || tracking) && html`<p>${courier ?? say("mail.tracking")}${tracking && html`: <bdi>${tracking}</bdi>`}</p>`}
      ${isComing && trackingUrl && html`<a class="button second" rel="noreferrer" href="${trackingUrl}">${say("mail.track")}</a>`}
      ${parcel.due && html`<p>${say("mail.toPay")}: <strong>${money(parcel.due)}</strong></p>`}
      ${order.news !== "not_arrived" && (state === "refused" || parcel.isUndecided) && html`<p>${say("page.notArrivedWhy")}</p>`}
      <ol class="journey">
        ${history.toReversed().map(({ state, at }) => html`<li>${say(`delivery.${state}`)} ${time(at)}</li>`)}
        <li>${say("delivery.dispatched")} ${time(parcel.sentAt)}</li>
      </ol>
    </section>`;
  };
  const [title, why] = newsIn(order, say, dayOf);
  const row = (name: string, amount: string) =>
    html`<div>
      <dt>${name}</dt>
      <dd>${amount}</dd>
    </div>`;
  const proposal = () => {
    const edit = order.edit;
    if (!edit) return null;
    if (edit.status !== "pending") return notice(say(`edit.${edit.status}`));
    const amount = (value: number) => moneyText(value, edit.currency, language.locale);
    const terms = (label: string, details: typeof edit.before) =>
      html` <h3>${label}</h3>
        <dl class="sums">
          ${details.items.map((item) => row(describeThing(item), amount(item.value)))}
          ${row(details.method, amount(details.delivery))}
          ${details.fee > 0 && row(say("cash"), amount(details.fee))}
          ${row(say("edit.discount"), amount(details.discount))}
          ${details.tax !== null && row(say("includedTax"), amount(details.tax))}
          ${row(say("total"), amount(details.total))}
        </dl>`;
    const deadline = momentText(edit.until, { locale: language.locale, timeZone });
    const { offset } = zoned(edit.until, timeZone);
    const to = order.editUrl + "/edit";
    const action = (decision: "accept" | "decline") =>
      form(
        { to },
        hidden("proposal", edit.proposal),
        hidden("decision", decision),
        button(say(`edit.${decision}`), decision === "accept" ? "main" : "second"),
      );
    return html`<section class="proposal">
      <h2>${say("edit.review")}</h2>
      <p>${say("edit.until")} <strong>${deadline} (${timeZone}, UTC${offset})</strong></p>
      ${terms(say("edit.before"), edit.before)} ${terms(say("edit.after"), edit.after)}
      <dl class="sums">
        ${row(say("receipt.difference"), amount(edit.difference))}
        ${row(say("balance"), amount(edit.due))}
        ${edit.credit > 0 && row(say("page.creditDue"), amount(edit.credit))}
      </dl>
      <div class="options">${action("accept")}${action("decline")}</div>
    </section>`;
  };
  const named = (thing: string) =>
    discount ? say("withCode", { thing, code: discount.code }) : thing;
  const place = (lines: readonly string[]) =>
    html`<p class="place">${lines.map((line) => html`<bdi>${line}</bdi>`)}</p>`;
  const pickedUp = collect && status === "collected" && parcels[0];
  const { paid, checking, credit, declined, deposit } = order;
  const checkingPayment = !order.held && (checking.$money[0] > 0 || order.news === "paying");
  const panel =
    order.payBy !== "cash" &&
    (toPay ||
      checkingPayment ||
      order.held ||
      (order.news === "thanks" && !collect && total.$money[0] > 0) ||
      credit.$money[0] > 0);
  const { receipts, tax, disputed, retained } = order;
  const adjustments = (payment: Pick<OpenedOrder, "refunded" | "goingBack" | "disputed">) => html`
    ${payment.refunded.$money[0] > 0 && row(say("page.refunded"), money(payment.refunded))}
    ${payment.goingBack.$money[0] > 0 && row(say("page.goingBack"), money(payment.goingBack))}
    ${payment.disputed.$money[0] > 0 && row(say("receipt.disputed"), money(payment.disputed))}
  `;
  const split = deposit && paid.$money[0] === deposit.$money[0] && due && due.$money[0] > 0;
  const cash = order.payBy === "cash";
  const pay = declined
    ? say("page.retry")
    : split
      ? say("page.reviewBalance")
      : toPay && say("pay", { amount: money(toPay.amount) });
  return {
    title,
    styles:
      buyerStyles +
      `
.proposal:first-child{margin-top:0;padding-top:0;border:0}
.proposal form+form{margin-top:0}
.proposal .sums+.sums{font-weight:600;border-top:1px solid var(--rule)}
.instructions{white-space:pre-line}
.return-options{border:0;min-width:0;padding:0;margin:0}
.return-options legend{padding:0;margin-bottom:.25rem}
.return-options .help{display:block}
.place bdi,.receipt .help,.summary .item dt{display:block}
.summary .item br{display:none}
.receipt .help{font-weight:400}
.receipt+.receipt{border-top:1px solid var(--rule)}
.receipt>div:first-child{font-weight:600}
.summary .sums+p{margin-top:1rem}
.shipment:first-child{margin-top:0;padding-top:0;border-top:0}
.shipment h2{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.5rem}
.shipment h2 span{font:550 .8125rem/1.5 var(--font);padding:.25rem .625rem;background:var(--soft);color:var(--onSoft);border-radius:1rem}
.shipment ul{padding-inline-start:1.25rem}
.journey{padding:0;list-style:none;margin:.75rem 0 0;font-size:.8125rem}
.journey li{display:flex;flex-wrap:wrap;gap:.25rem .75rem;justify-content:space-between;align-items:baseline;padding:.375rem 0}
.journey time{color:var(--muted);font-variant-numeric:tabular-nums}
`,
    ...(checkingPayment && { refreshAfter: 60 }),
    body: html`<div class="purchase">
        <div>
          ${proposal()} ${invalid && notice(say("return.invalid"), true)}
          ${why !== undefined && html`<p class="lead">${why}</p>`}
          ${lines.flatMap((line) => stockNotices(line, say).map((text) => notice(text)))}
          ${
            panel &&
            html` <h2>${say("payment")}</h2>
              ${
                total.$money[0] > 0 &&
                !refunded.$money[0] &&
                !goingBack.$money[0] &&
                !disputed.$money[0] &&
                html` <progress
                  aria-label="${say("page.paid")}"
                  max="${total.$money[0]}"
                  value="${paid.$money[0]}"
                  class="${checkingPayment ? "pending" : ""}"
                ></progress>`
              }
              <dl class="sums">
                ${row(say("total"), money(total))}
                ${paid.$money[0] > 0 && row(say(split ? "page.deposit" : "page.paid"), money(paid))}
                ${checking.$money[0] > 0 && row(say("page.checking"), money(checking))}
                ${due && due.$money[0] > 0 && !checkingPayment && row(say("balance"), money(due))}
                ${credit.$money[0] > 0 && row(say("page.creditDue"), money(credit))}
              </dl>`
          }
          ${
            order.checkUrl
              ? form({ to: order.checkUrl }, button(say("page.check"), "second"))
              : toPay && html`<a class="button" href="${toPay.url}">${pay}</a>`
          }
          ${cash && !parcels.length && due && due.$money[0] > 0 && html`<p>${say("mail.toPay")}: <strong>${money(due)}</strong></p>`}
          ${
            collect &&
            !order.held &&
            status !== "cancelled" &&
            html` <section class="shipment">
              <h2>${say("delivery.pickup")}</h2>
              ${
                pickedUp
                  ? html`<p>${say("delivery.collected")} ${time(pickedUp.sentAt)}</p>`
                  : html`
                      ${place(collect.place.split("\n"))}
                      ${
                        collect.isReady
                          ? html`<div class="notice">
                              ${say("delivery.reference")} <strong>${number}</strong>
                            </div>`
                          : html`<p class="help">${say("delivery.wait")}</p>`
                      }
                    `
              }
            </section>`
          }
          ${!collect && parcels.toSorted((a, b) => Number(isStranded(a)) - Number(isStranded(b)) || b.number - a.number).map(aboutParcel)}
          ${returnForms(order, path, say, money)}
          ${
            status === "part_sent" &&
            toCome.length > 0 &&
            html`<section class="shipment">
              <h2>${say("mail.later")}</h2>
              ${listed(toCome)}
            </section>`
          }
          ${
            (receipts.length > 1 || (cash && receipts.length > 0 && parcels.length > 1)) &&
            html`<section class="shipment">
              <h2>${say("receipt.history")}</h2>
              ${receipts.map(
                (receipt) => html`
                  <dl class="sums receipt">
                    <div>
                      <dt>
                        ${say(`receipt.${receipt.purpose}`)}
                        ${receipt.parcel && say("page.parcel", { number: String(receipt.parcel) })}
                        ${receipt.paidAt && html`<span class="help">${time(receipt.paidAt)}</span>`}
                      </dt>
                      <dd>${money(receipt.amount)}</dd>
                    </div>
                    ${adjustments(receipt)}
                  </dl>
                `,
              )}
            </section>`
          }
          ${order.exchanges.map(({ kind, number, difference, url }) => {
            const label = say(`receipt.${kind}`, { number });
            return html`<section class="shipment">
              <h2>${url ? html`<a href="${url}">${label}</a>` : label}</h2>
              <dl class="sums">${row(say("receipt.difference"), money(difference))}</dl>
            </section>`;
          })}
        </div>
        <div class="summary">
          <h2>${order.news === "nothing" ? say("yourOrder") : say("order", { number })}</h2>
          <dl class="sums">
            ${lines.map(
              (line) =>
                html`<div class="item">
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
            ${row(say(collect ? "delivery.pickup" : "forDelivery"), delivery.$money[0] === 0 ? say("free") : money(delivery))}
            ${fee && row(say("cash"), money(fee))}
            <div class="total">
              <dt>${say("total")}</dt>
              <dd>${money(total)}</dd>
            </div>
            ${tax && row(say("includedTax"), money(tax))}
            ${!panel && paid.$money[0] > 0 && row(say("page.paid"), money(paid))}
            ${cash && parcels.length > 0 && due && due.$money[0] > 0 && row(say("mail.toPay"), money(due))}
            ${adjustments(order)}
            ${(refunded.$money[0] > 0 || disputed.$money[0] > 0) && row(say("receipt.retained"), money(retained))}
          </dl>
          ${order.documents.map(
            ({ kind, number, url, credit }) =>
              html`<p>
                <a href="${url}"
                  >${say(kind === "invoice" ? "page.invoice" : "page.credit", { number })}</a
                >
                ${credit && html` · ${money(credit.amount)}<br />${say("includedTax")} ${money(credit.tax)}`}
              </p>`,
          )}
          ${
            address &&
            status !== "cancelled" &&
            html`<section>
              <h2>${say("mail.to")}</h2>
              ${place(address.lines)}
            </section>`
          }
          ${
            leftOut &&
            html`<p>${say("page.leftOut")}</p>
              ${leftOut.signInUrl !== null && html`<p><a class="button second" href="${leftOut.signInUrl}">${say("page.signIn")}</a></p>`}`
          }
        </div>
      </div>
      <p class="others"><a href="/">${say("page.shop")}</a></p>`,
  };
}

const showOrder = Effect.fnUntraced(function* (asked: Visit, check = false, invalid = false) {
  const order = yield* orderOfLink(asked.params["link"] ?? "");
  if (!order) {
    const say = forVisitors.in(asked.language);
    return yield* show(asked, { title: say("lost"), status: 404, body: notice(say("page.gone")) });
  }
  if (check) {
    const { toCheck } = yield* fundingOf(order.id);
    for (const payment of toCheck) yield* checkPayment(payment);
    return yield* goOn(asked, (yield* orderUrl(order)).href);
  }
  const { timeZone } = (yield* Call).release.definition;
  const language = order.follows_browser ? asked.language : yield* readerFor(order.language);
  return yield* show(
    { ...asked, language },
    orderPage(
      yield* describeOrder(order),
      language,
      timeZone,
      `/pakshi/order/${order.link}`,
      invalid,
    ),
  );
});

const submitReturn = Effect.fnUntraced(function* (visit: Visit, data: FormData) {
  const link = visit.params["link"] ?? "";
  const input = submittedReturn(data);
  if (!input) return yield* showOrder(visit, false, true);
  return yield* buyerRequest({ link, ...input }).pipe(
    Effect.flatMap(() => goOn(visit, builtInOrderUrl(link, visit.url).href)),
    Effect.catchTag("Refusal", () => showOrder(visit, false, true)),
  );
});

const decide = Effect.fnUntraced(function* (visit: Visit, body: FormData) {
  const link = visit.params["link"] ?? "";
  const proposal = body.get("proposal");
  const decision = body.get("decision");
  const say = forVisitors.in(visit.language);
  const failed = show(visit, {
    status: 409,
    title: say("edit.review"),
    body: html` ${notice(say("edit.failed"), true)}
      <a href="${`/pakshi/order/${link}`}">${say("page.see")}</a>`,
  });
  if (typeof proposal !== "string" || (decision !== "accept" && decision !== "decline"))
    return yield* failed;
  return yield* respondToEdit({ link, proposal, decision }).pipe(
    Effect.andThen(goOn(visit, builtInOrderUrl(link, visit.url).href)),
    Effect.catchTag("Refusal", () => failed),
  );
});

/** Pakshi's own page of an order, for the thanks and for everything that comes later. */
export const orderRoutes = pageRoutes([
  {
    method: "POST",
    path: "/pakshi/order/:link/return",
    answer: (visit, data) => Effect.orDie(submitReturn(visit, data)),
  },
  {
    method: "GET",
    path: "/pakshi/order/:link",
    answer: (visit) => Effect.orDie(showOrder(visit)),
  },
  {
    method: "POST",
    path: "/pakshi/order/:link/check",
    answer: (visit) => Effect.orDie(showOrder(visit, true)),
  },
  {
    method: "POST",
    path: "/pakshi/order/:link/edit",
    answer: (visit, body) => Effect.orDie(decide(visit, body)),
  },
] satisfies readonly PageRoute<
  Effect.Services<ReturnType<typeof showOrder | typeof decide | typeof submitReturn>>
>[]);
