import { day, dayOf, isDay } from "@repo/definition/values";
import { chooseIn, inOrderOf, pageOfIds } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, isOneOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordOf } from "../books/rows.ts";
import type { MembershipsAsked, money } from "../contract/staff.ts";
import { knownRenewal, stepOf } from "../renewing/calendar.ts";
import { cancelRenewal, endAtOnce } from "../renewing/cancel.ts";
import { goOn, pausePlan } from "../renewing/pause.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alertsAbout } from "./alerts.ts";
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
export const chooseMemberships = Effect.fnUntraced(function* (
  asked: typeof MembershipsAsked.Type,
  holds: typeof heldMemberships = heldMemberships,
) {
  const { sql } = yield* Books;
  const held = sql`(paused = 0 AND paused_until IS NULL AND ${yield* holds})`;
  const shown = {
    running: sql`state IN ('active', 'waiting')`,
    failing: sql`failed_at IS NOT NULL AND state = 'active' AND renews = 1
      AND replaced_by IS NULL AND NOT ${held}`,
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
  const holds = yield* Effect.cached(heldMemberships);
  const chosen = yield* chooseMemberships(asked, holds);
  const { ids, nextCursor, total, seen } = yield* pageOfIds(chosen, [show, search, where], asked);
  const rows = inOrderOf(ids, yield* subscriptions.find(isOneOf(sql, "id", ids)));
  return { items: yield* membershipLines(rows, holds), nextCursor, total, seen };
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
  const renewal = yield* knownRenewal(one);
  return {
    ...membershipLine(one, renewal.kind === "held"),
    accountId: yield* accountOfBuyer(one),
    renewal: renewal.kind,
    card:
      renewal.kind === "automatic" || renewal.kind === "provider"
        ? (one.method?.label ?? null)
        : null,
    record: recordOf(one),
    madeRecord,
    opens,
    next: isOver ? null : stepOf(one, renewal),
    replacedBy,
    payments: yield* paymentLines(
      (yield* payments.find(sql`subscription_id = ${id}`)).toReversed(),
    ),
    alerts: yield* alertsAbout(sql`a.subscription_id = ${id}`),
    story: yield* storyOf(sql`subscription_id = ${id}`),
  };
});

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
