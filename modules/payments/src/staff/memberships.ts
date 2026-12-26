import { dayOf, isDay } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordOf } from "../books/rows.ts";
import type { money } from "../contract/staff.ts";
import { hoursToCharge, stepOf } from "../renewing/calendar.ts";
import { cancelRenewal, endAtOnce } from "../renewing/cancel.ts";
import { goOn, pausePlan } from "../renewing/pause.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alertsAbout } from "./alerts.ts";
import {
  accountOfBuyer,
  contains,
  membershipLine,
  pageSize,
  staffName,
  paymentLines,
  storyOf,
} from "./lines.ts";
import { missing } from "./payments.ts";

export const searchMemberships = Effect.fnUntraced(function* ({
  search,
  show,
  cursor,
}: InputOf<typeof money, "memberships">) {
  const { sql, subscriptions } = yield* Books;
  const shown = {
    running: sql`state IN ('active', 'waiting')`,
    failing: sql`failed_at IS NOT NULL AND state = 'active' AND renews = 1
      AND replaced_by IS NULL`,
    stopped: sql`state = 'active' AND (times IS NULL OR times_paid < times)
      AND (renews = 0 OR replaced_by IS NOT NULL)`,
    over: sql`state IN ('ended', 'replaced')`,
  };
  const typed = search.trim();
  const matching = [
    sql`id = ${typed}`,
    ...(yield* contains(typed, ["title", "buyer_name", "buyer_email"])),
  ];
  const { items, nextCursor } = yield* subscriptions.page(
    sql`${shown[show]} AND ${typed === "" ? sql`1` : sql.or(matching)}`,
    pageSize,
    cursor,
  );
  return { items: items.map(membershipLine), nextCursor };
});

export const showMembership = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof money, "membership">) {
  const { sql, payments, subscriptions } = yield* Books;
  const one = yield* subscriptions.one(id);
  if (!one) return yield* missing();
  const isOver = one.state === "ended" || one.state === "replaced";
  const { madeRecord, opens, replacedBy } = one;
  // Without the keys of the provider nobody is charged, and the clock looks again.
  const hours = yield* hoursToCharge(one).pipe(Effect.orElseSucceed(() => null));
  return {
    ...membershipLine(one),
    accountId: yield* accountOfBuyer(one),
    card: hours === null ? null : (one.method?.label ?? null),
    record: recordOf(one),
    madeRecord,
    opens,
    next: isOver ? null : stepOf(one, hours),
    replacedBy,
    payments: yield* paymentLines(
      (yield* payments.find(sql`subscription_id = ${id}`)).toReversed(),
    ),
    alerts: yield* alertsAbout(sql`a.subscription_id = ${id}`),
    story: yield* storyOf(sql`subscription_id = ${id}`),
  };
});

const day = 86_400_000;

export const pauseMembership = Effect.fnUntraced(function* ({
  membership,
  until,
}: InputOf<typeof money, "pause">) {
  const timeZone = yield* siteTimeZone;
  const now = yield* Clock.currentTimeMillis;
  if (!isDay(until) || until <= dayOf(now, timeZone) || until > dayOf(now + 366 * day, timeZone))
    return yield* staffRefusal("invalid", forStaff.said("pause.day"), { fields: ["until"] });
  const morning = Temporal.PlainDate.from(until).toZonedDateTime(timeZone).epochMilliseconds;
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
