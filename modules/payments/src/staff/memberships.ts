import { startOfDay, dayOf, isDay } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import { chooseIn, inOrderOf, pageOfIds } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, isOneOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { dealOf, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import type { MembershipsAsked, money } from "../contract/staff.ts";
import { paymentLinks } from "../reading/links.ts";
import { cancelRenewal, endAtOnce } from "../renewing/cancel.ts";
import { canPause, goOn, pausePlan } from "../renewing/pause.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alertsAbout } from "./alerts.ts";
import { mismatchesOf } from "./evidence.ts";
import {
  accountOfBuyer,
  contains,
  heldMemberships,
  membershipLine,
  membershipLines,
  paymentLines,
  staffName,
  storyOf,
} from "./lines.ts";
import { membershipsTable } from "./lists.ts";
import { missing } from "./payments.ts";

/** All of them, for whoever chooses many. */
export const chooseMemberships = Effect.fnUntraced(function* (asked: typeof MembershipsAsked.Type) {
  const { sql } = yield* Books;
  const held = sql`(paused = 0 AND paused_until IS NULL AND ${yield* heldMemberships})`;
  const shown = {
    attention: sql`(EXISTS (SELECT 1 FROM payments_attention a
        LEFT JOIN payments p ON p.id = a.payment_id
        WHERE a.solved_at IS NULL
          AND payments_subscriptions.id IN (a.subscription_id, p.subscription_id))
      OR (state IN ('active', 'waiting') AND replaced_by IS NULL AND (paused = 1
        OR (renews = 1 AND (failed_at IS NOT NULL OR owed_since IS NOT NULL OR reminders > 0
          OR ${held})))))`,
    running: sql`state IN ('active', 'waiting')`,
    stopped: sql`state = 'active' AND (times IS NULL OR times_paid < times)
      AND (renews = 0 OR replaced_by IS NOT NULL OR ${held})`,
    over: sql`state IN ('ended', 'replaced')`,
  };
  const typed = (asked.search ?? "").trim();
  const matching = [
    sql`id = ${typed}`,
    ...(yield* contains(typed, ["title", "buyer_name", "buyer_email"])),
  ];
  const wanted = sql`${shown[asked.show]} AND ${typed === "" ? sql`1` : sql.or(matching)}`;
  return yield* chooseIn(membershipsTable, wanted, asked);
});

export const searchMemberships = Effect.fnUntraced(function* (
  asked: InputOf<typeof money, "memberships">,
) {
  const { sql, subscriptions } = yield* Books;
  const { search, show, where = {} } = asked;
  const chosen = yield* chooseMemberships(asked);
  const { ids, nextCursor, total, seen } = yield* pageOfIds(chosen, [show, search, where], asked);
  const rows = inOrderOf(ids, yield* subscriptions.find(isOneOf(sql, "id", ids)));
  return { items: yield* membershipLines(rows), nextCursor, total, seen };
});

/** What the buyer agreed to when they gave the card or the account that is charged now. */
const consentTo = Effect.fnUntraced(function* ({ approvedBy }: Subscription) {
  const attempt = yield* (yield* Books).attempts.one(approvedBy);
  const agreement = attempt?.asked && "agreement" in attempt.asked ? attempt.asked.agreement : null;
  if (!attempt || !agreement) return null;
  const { minorUnits, currency } = agreement.most;
  return { at: attempt.paidAt ?? attempt.createdAt, most: wireMoney(minorUnits, currency) };
});

/** Which time each payment pays for. */
const periodsOf = Effect.fnUntraced(function* (payments: readonly Payment[]) {
  const { sql, attempts } = yield* Books;
  const ids = payments.flatMap(({ paidBy }) => paidBy ?? []);
  const paying = new Map(
    (yield* attempts.find(isOneOf(sql, "id", ids))).map((attempt) => [attempt.id, attempt]),
  );
  return new Map(
    payments.flatMap((payment) => {
      const attempt = paying.get(payment.paidBy ?? "");
      const deal = attempt ? dealOf(payment, attempt) : payment.deal;
      return deal ? [[payment.id, { from: deal.starts, until: deal.until }] as const] : [];
    }),
  );
});

export const showMembership = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof money, "membership">) {
  const { sql, payments, subscriptions } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (!one) return yield* missing();
  const line = yield* membershipLine(one);
  const links = yield* paymentLinks([{ record: recordOf(one), opens: one.opens }]);
  const chargesItself = ["automatic", "provider", "enrolling"].includes(line.renewal);
  const paid = (yield* payments.find(sql`subscription_id = ${id}`)).toReversed();
  const periods = yield* periodsOf(paid);
  return {
    ...line,
    accountId: yield* accountOfBuyer(one),
    card: chargesItself ? (one.method?.label ?? null) : null,
    consent: chargesItself ? yield* consentTo(one) : null,
    record: links.record(recordOf(one)),
    madeRecord: one.madeRecord,
    opens: links.opens(one.opens),
    canPause: line.state === "active" && (yield* canPause(one, yield* Clock.currentTimeMillis)),
    replacedBy: one.replacedBy,
    mismatches: yield* mismatchesOf(id),
    payments: (yield* paymentLines(paid)).map((payment) => ({
      ...payment,
      period: periods.get(payment.id) ?? null,
    })),
    // Staff decide about disputed money on the page of its payment.
    alerts: yield* alertsAbout(sql`${id} IN (a.subscription_id, p.subscription_id)`),
    story: yield* storyOf(sql`subscription_id = ${id}`),
  };
});

export const pauseMembership = Effect.fnUntraced(function* ({
  membership,
  until,
}: InputOf<typeof money, "pause">) {
  const timeZone = yield* siteTimeZone;
  const now = yield* Clock.currentTimeMillis;
  const today = dayOf(now, timeZone);
  if (
    !isDay(until) ||
    until <= today ||
    until > Temporal.PlainDate.from(today).add({ years: 1 }).toString()
  )
    return yield* staffRefusal("invalid", forStaff.said("pause.day"), { fields: ["until"] });
  const morning = startOfDay(until, timeZone);
  if (!(yield* pausePlan(membership, morning, yield* staffName)))
    return yield* staffRefusal("condition", forStaff.said("pause.cannot"));
});

export const endPause = Effect.fnUntraced(function* ({
  membership,
}: InputOf<typeof money, "go_on">) {
  const one = yield* (yield* Books).subscriptions.one(membership);
  if (one?.pausedUntil == null)
    return yield* staffRefusal("condition", forStaff.said("pause.over"));
  yield* goOn(one, yield* staffName);
}, transaction);

export const stopMembership = Effect.fnUntraced(function* ({
  membership,
  now,
}: InputOf<typeof money, "stop">) {
  const note = {
    _tag: "stopped_by_staff",
    staff: (yield* Call).staff?.name ?? "",
    now,
  } as const;
  yield* now ? endAtOnce(membership, note) : cancelRenewal(membership, note);
});
