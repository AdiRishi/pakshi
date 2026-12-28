import { Database } from "@repo/module/runtime";
import { button, form, goOn, hidden, html, notice, show, type Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { isBoughtAgain, openPaymentsOf } from "../books/in-parts.ts";
import type { Subscription } from "../books/rows.ts";
import { knownRenewal, renewalOf } from "../renewing/calendar.ts";
import { cancelRenewal, renewAfterAll } from "../renewing/cancel.ts";
import { endOfPlan } from "../renewing/next-payment.ts";
import { settle } from "../settling/settle.ts";
import { payUrl } from "../starting/addresses.ts";
import { canChangeCard, changeCard, isBuyer } from "./card.ts";
import { showEntrance } from "./entrance.ts";
import { message, readerIn, trouble, writingFor } from "./look.ts";

/** With the page in the language of the subscription, which its emails have too. */
const openPage = Effect.fnUntraced(function* (asked: Visit) {
  if (!(yield* Database).hasModule("payments")) return { one: null, visit: asked };
  const { sql, subscriptions } = yield* Books;
  const [one] = yield* subscriptions.find(sql`secret = ${asked.params["secret"] ?? ""}`);
  if (!one) return { one: null, visit: asked };
  const language = yield* readerIn(one.language, asked.language);
  return { one, visit: { ...asked, language } };
});
type Outcome = "stopped" | "kept" | "cardSaved" | "cardOnceWhy" | "tryLater";
const sayings: readonly Outcome[] = ["stopped", "kept", "cardSaved", "cardOnceWhy", "tryLater"];

/** Where a buyer stops a subscription, changes their mind or the card, without signing in. */
export const showSubscription = Effect.fnUntraced(function* (asked: Visit) {
  const { one, visit } = yield* openPage(asked);
  const { say } = yield* writingFor(visit);
  if (!one) return yield* message(visit, say("missing"), say("missingWhy"), { status: 404 });
  const done = visit.url.searchParams.get("done");
  const said = sayings.find((saying) => saying === done);
  const isOver = one.state === "ended" || one.state === "replaced";
  return yield* show(visit, {
    title: say("plan"),
    heading: one.title,
    wide: true,
    body: html`${said && (said === "tryLater" ? trouble(say(said)) : notice(say(said)))}
    ${isOver ? html`<p class="lead">${say("over")}</p>` : yield* describe(visit, one)}
    ${yield* listPayments(visit, one)}`,
  });
});

const describe = Effect.fnUntraced(function* (visit: Visit, one: Subscription) {
  const { say, money, date } = yield* writingFor(visit);
  const { price, currency, paidUntil, state, failedAt, method } = one;
  const renewal = yield* renewalOf(one);
  if (renewal.kind === "paid")
    return html`<p class="lead">${say("allPaid", { times: String(one.times) })}</p>`;
  const renews = renewal.kind !== "off";
  const amount = money(price, currency);
  const path = `/pakshi/subscriptions/${one.secret}`;
  const now = yield* Clock.currentTimeMillis;
  const held = renewal.kind === "held";
  const due = (yield* openPaymentsOf(one)).filter(({ bill }) => (renews && !held) || bill !== null);
  const ends = yield* endOfPlan(one);
  const isCharged = renewal.kind === "automatic" || renewal.kind === "provider";
  const canNow = one.scheduleZone === null && (yield* canChangeCard(one)).now;
  const action = (what: string, words: string, look: "main" | "second" | "danger" = "second") =>
    form({ to: path }, hidden("do", what), button(words, look));
  return html`<p class="lead">
      ${say("price", { amount, every: say(one.every) })}
      ${state === "waiting" ? say("starts", { day: date(one.startsAt) }) : say("lasts", { day: date(paidUntil) })}
    </p>
    ${one.times !== null && html`<p>${say("partsPaid", { paid: String(one.timesPaid), times: String(one.times) })}</p>`}
    ${one.pausedUntil !== null && html`<p>${say("onBreak", { day: date(one.pausedUntil) })}</p>`}
    ${failedAt !== null && trouble(say("failed"))}
    ${yield* Effect.forEach(due, (payment) =>
      Effect.map(
        payUrl(payment),
        (url) =>
          html`<p>
            <a class="button" href="${url}" target="_top"
              >${say("payNow", { amount: money(payment.amount, currency) })}</a
            >
          </p>`,
      ),
    )}
    <section>
      ${
        renewal.kind === "stopping" || renewal.kind === "enrolling"
          ? html`<p>${say(renewal.kind)}</p>`
          : held
            ? html`<p>${say("held")}</p>
                ${
                  canNow &&
                  paidUntil > now &&
                  (yield* isBuyer(one)) &&
                  action("authorize", say("authorize", { amount, every: say(one.every) }), "main")
                }`
            : renews
              ? html`<p>
                    ${
                      one.paused
                        ? say("paused")
                        : isCharged && method
                          ? say("renews", { amount, day: date(ends), card: method.label })
                          : say("renewsByLink", { amount, day: date(ends) })
                    }
                  </p>
                  ${
                    one.scheduleZone === null &&
                    method &&
                    (canNow
                      ? action("card", say("card"))
                      : html`${action("card", say("cardOnce"))}
                          <p class="help">${say("cardOnceWhy")}</p>`)
                  }`
              : html`<p>${say("off", { day: date(ends) })}</p>
                  ${
                    one.scheduleZone === null &&
                    paidUntil > now &&
                    one.replacedBy === null &&
                    one.owedSince === null &&
                    !(yield* isBoughtAgain(one)) &&
                    action("keep", say("keep"), "main")
                  }`
      }
    </section>
    ${
      renews &&
      renewal.kind !== "stopping" &&
      html`<section>
        <p>
          ${
            one.pausedUntil === null
              ? say("stopWhy", { day: date(Math.max(ends, now)) })
              : say("stopWhyPaused", { from: date(one.pausedUntil), day: date(ends) })
          }
        </p>
        ${action("stop", say("stop"), "danger")}
      </section>`
    }`;
});

const listPayments = Effect.fnUntraced(function* (visit: Visit, one: Subscription) {
  const { say, money, date } = yield* writingFor(visit);
  const { sql, payments: all } = yield* Books;
  const payments = yield* all.find(sql`subscription_id = ${one.id}
    AND state IN ('paid', 'processing')`);
  return html`<section>
    <h2>${say("payments")}</h2>
    ${payments.length === 0 && html`<p class="help">${say("none")}</p>`}
    ${payments
      .toReversed()
      .map(
        ({ amount, currency, paidAt, createdAt, state, refunded }) =>
          html`<p>
            ${date(paidAt ?? createdAt)}: <strong>${money(amount, currency)}</strong>${
              state === "processing" && `, ${say("processing")}`
            }${refunded > 0 && `, ${say("refunded", { amount: money(refunded, currency) })}`}
          </p>`,
      )}
  </section>`;
});

export const answerSubscription = Effect.fnUntraced(function* (asked: Visit, answers: FormData) {
  const { one, visit } = yield* openPage(asked);
  const { say } = yield* writingFor(visit);
  if (!one) return yield* message(visit, say("missing"), say("missingWhy"), { status: 404 });
  const path = `/pakshi/subscriptions/${one.secret}`;
  const done = (outcome: Outcome) => goOn(visit, `${path}?done=${outcome}`);
  switch (answers.get("do")) {
    case "stop":
      yield* cancelRenewal(one.id);
      return one.scheduleZone === null ? yield* done("stopped") : yield* goOn(visit, path);
    case "keep": {
      if (one.scheduleZone !== null) return yield* goOn(visit, path);
      yield* renewAfterAll(one.id);
      const latest = yield* (yield* Books).subscriptions.one(one.id);
      if (!latest || (yield* knownRenewal(latest)).kind === "held") return yield* goOn(visit, path);
      return yield* done("kept");
    }
    case "authorize":
    case "card": {
      if (one.scheduleZone !== null) return yield* goOn(visit, path);
      if (one.state !== "active" && one.state !== "waiting") return yield* goOn(visit, path);
      const { kind } = yield* renewalOf(one);
      const held = kind === "held";
      if (
        kind === "off" ||
        kind === "paid" ||
        held !== (answers.get("do") === "authorize") ||
        (held && one.paidUntil <= (yield* Clock.currentTimeMillis))
      )
        return yield* goOn(visit, path);
      const { next, ...way } = yield* changeCard(one, visit.language, held);
      if (next === "later") return yield* done("cardOnceWhy");
      if ("entrance" in way) return yield* showEntrance(visit, path, way.entrance);
      return yield* done("tryLater");
    }
    default:
      return yield* goOn(visit, path);
  }
});

/** The buyer comes back from the page for another card. */
export const cardGiven = Effect.fnUntraced(function* (asked: Visit) {
  const { one, visit } = yield* openPage(asked);
  const path = `/pakshi/subscriptions/${visit.params["secret"]}`;
  if (!one) return yield* goOn(visit, path);
  const { sql, subscriptions, attempts: all, watched } = yield* Books;
  const attempts = yield* all.find(sql`subscription_id = ${one.id}
    AND kind = 'card' AND ${watched}`);
  for (const { id } of attempts) yield* settle(id);
  const latest = yield* subscriptions.one(one.id);
  const isSaved = attempts.some(({ id }) => id === latest?.approvedBy);
  return yield* goOn(visit, isSaved ? `${path}?done=cardSaved` : path);
});
