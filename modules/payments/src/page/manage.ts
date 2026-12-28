import { Accounts } from "@repo/accounts";
import type { SubscriptionRenewal } from "@repo/definition/wire";
import { Database } from "@repo/module/runtime";
import { button, form, goOn, hidden, html, notice, show, type Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { Books } from "../books/books.ts";
import { isBoughtAgain, openPaymentsOf } from "../books/in-parts.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import type { Subscription } from "../books/rows.ts";
import {
  endsUnpaid,
  isDueAtProvider,
  shownRenewal,
  stepOf,
  waitsForKeys,
} from "../renewing/calendar.ts";
import { cancelRenewal, renewAfterAll } from "../renewing/cancel.ts";
import { endOfPlan, isBeingPaid } from "../renewing/next-payment.ts";
import { remindsBefore } from "../rules/renewals.ts";
import { settle } from "../settling/settle.ts";
import { manageUrl, payUrl } from "../starting/addresses.ts";
import { currentPerson } from "../starting/people.ts";
import { askForLink, canChangeCard, changeCard, goesOnByLink, isBuyer } from "./card.ts";
import { showEntrance } from "./entrance.ts";
import { message, readerIn, signInFor, trouble, writingFor } from "./look.ts";

/** With the page in the language of the subscription, which its emails have too. */
const openPage = Effect.fnUntraced(function* (asked: Visit) {
  if (!(yield* Database).hasModule("payments")) return { one: null, visit: asked };
  const { sql, subscriptions } = yield* Books;
  const [one] = yield* subscriptions.find(sql`secret = ${asked.params["secret"] ?? ""}`);
  if (!one) return { one: null, visit: asked };
  const language = yield* readerIn(one.language, asked.language);
  return { one, visit: { ...asked, language } };
});
const sayings = ["stopped", "kept", "cardSaved", "cardOnceWhy", "linkAsked", "tryLater"] as const;
type Outcome = (typeof sayings)[number];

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

/** Whether another card would change anything. A provider's own schedule keeps the one it has. */
const usesCard = (one: Subscription, renewal: SubscriptionRenewal) =>
  one.scheduleZone === null && (renewal === "automatic" || one.needsBuyer);

const describe = Effect.fnUntraced(function* (visit: Visit, one: Subscription) {
  const { say, money, date } = yield* writingFor(visit);
  const { price, currency, paidUntil, state, failedAt, method } = one;
  const renewal = yield* shownRenewal(one);
  const hasNoKeys = waitsForKeys(renewal);
  if (renewal.kind === "paid")
    return html`<p class="lead">${say("allPaid", { times: String(one.times) })}</p>`;
  const renews = renewal.kind !== "off";
  const amount = money(price, currency);
  const path = `/pakshi/subscriptions/${one.secret}`;
  const now = yield* Clock.currentTimeMillis;
  const held = renewal.kind === "held";
  const open = yield* openPaymentsOf(one);
  const perhapsPaid = yield* mayBePaid(open.map(({ id }) => id));
  const isUnsettled =
    perhapsPaid.size > 0 || (renewal.kind !== "stopping" && isDueAtProvider(one, now));
  const due = open.filter(
    ({ id, bill }) => !perhapsPaid.has(id) && ((renews && !held && !hasNoKeys) || bill !== null),
  );
  const ends = yield* endOfPlan(one);
  const isCharged = renewal.kind === "automatic" || renewal.kind === "provider";
  // A buyer can stop it also while the owner's keys are missing.
  const canNow =
    one.scheduleZone === null &&
    Option.exists(yield* Effect.option(canChangeCard(one)), (card) => card.now);
  const hasCard = method !== null && !hasNoKeys && usesCard(one, renewal.kind);
  const isPaying = yield* isBeingPaid(one);
  const unpaid =
    failedAt !== null &&
    [
      say("failed"),
      renews &&
        !one.paused &&
        !hasNoKeys &&
        !isUnsettled &&
        say("mail.toPayEnds", { day: date(endsUnpaid(one)) }),
    ]
      .filter(Boolean)
      .join(" ");
  const triesAgain = renewal.kind === "provider" || stepOf(one, renewal)?.what === "charge";
  const nextCharge = () => {
    if (one.paused) return say("paused");
    const next = { amount, day: date(ends) };
    if (isPaying) return say("onItsWayWhy");
    if (hasNoKeys) return say("waitsForProvider", next);
    if (isCharged && method && (failedAt === null || triesAgain))
      return failedAt === null
        ? say("renews", { ...next, card: method.label })
        : say("triesAgain", { card: method.label });
    if (!due.length) return say("renewsByLink", next);
    const why = say("mail.toPayWhy", { ...next, title: one.title });
    return unpaid ? why : `${why} ${say("mail.toPayEnds", { day: date(endsUnpaid(one)) })}`;
  };
  const action = (what: string, words: string, look: "main" | "second" | "danger" = "second") =>
    form({ to: path }, hidden("do", what), button(words, look));
  return html`<p class="lead">
      ${say("price", { amount, every: say(one.every) })}
      ${state === "waiting" ? say("starts", { day: date(one.startsAt) }) : say("lasts", { day: date(paidUntil) })}
    </p>
    ${one.times !== null && html`<p>${say("partsPaid", { paid: String(one.timesPaid), times: String(one.times) })}</p>`}
    ${one.pausedUntil !== null && html`<p>${say("onBreak", { day: date(one.pausedUntil) })}</p>`}
    ${unpaid && trouble(unpaid)}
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
      ${isUnsettled && notice(say("mayBePaid"))}
      ${
        renewal.kind === "stopping" || renewal.kind === "enrolling"
          ? html`<p>
              ${one.renews ? say(renewal.kind) : say("stopAsked", { day: date(paidUntil) })}
            </p>`
          : held
            ? html`<p>${say("held")}</p>
                ${paidUntil > now && (yield* wayOn(visit, one, canNow))}`
            : renews
              ? html`${!isUnsettled && html`<p>${nextCharge()}</p>`}
                ${
                  hasCard &&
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

/** What the buyer of a plan on hold can do. Everybody else can only read the page. */
const wayOn = Effect.fnUntraced(function* (visit: Visit, one: Subscription, canNow: boolean) {
  const { say, money, date } = yield* writingFor(visit);
  const path = `/pakshi/subscriptions/${one.secret}`;
  if (yield* isBeingPaid(one)) return html`<p>${say("onItsWayWhy")}</p>`;
  if (!(yield* isBuyer(one))) {
    const canSignIn =
      one.accountId !== null &&
      (yield* currentPerson) === null &&
      (yield* (yield* Accounts).canSignIn(one.accountId));
    if (!canSignIn) return null;
    const url = yield* signInFor(visit, yield* manageUrl(one));
    return html`<p><a class="button" href="${url}">${say("signIn")}</a></p>`;
  }
  if (canNow) {
    const amount = money(one.price, one.currency);
    const words = say("authorize", { amount, every: say(one.every) });
    return form({ to: path }, hidden("do", "authorize"), button(words));
  }
  const canAsk = yield* Effect.option(goesOnByLink(one));
  if (!Option.getOrElse(canAsk, () => false)) return null;
  const sendsAt = Math.max(one.paidUntil - remindsBefore, yield* Clock.currentTimeMillis);
  return html`<p>${say("heldLink", { day: date(sendsAt) })}</p>
    ${form({ to: path }, hidden("do", "link"), button(say("askForLink")))}`;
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
      if (!latest || (yield* shownRenewal(latest)).kind === "held") return yield* goOn(visit, path);
      return yield* done("kept");
    }
    case "link": {
      const outcome = yield* askForLink(one).pipe(
        Effect.map((isAsked) => (isAsked ? ("linkAsked" as const) : null)),
        Effect.catchTag("ProviderUnclear", () => Effect.succeed("tryLater" as const)),
      );
      return outcome ? yield* done(outcome) : yield* goOn(visit, path);
    }
    case "authorize":
    case "card": {
      if (one.scheduleZone !== null) return yield* goOn(visit, path);
      if (one.state !== "active" && one.state !== "waiting") return yield* goOn(visit, path);
      const renewal = yield* shownRenewal(one);
      if (waitsForKeys(renewal)) return yield* done("tryLater");
      const { kind } = renewal;
      const held = kind === "held";
      if (
        kind === "off" ||
        kind === "paid" ||
        held !== (answers.get("do") === "authorize") ||
        (!held && !usesCard(one, kind)) ||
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
