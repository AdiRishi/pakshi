import type { Period } from "@repo/access";
import type * as Effect from "effect/Effect";

import type { Subscription } from "../books/rows.ts";
import type { MembershipLine } from "../contract/staff.ts";
import {
  endsUnpaid,
  periodOf,
  periodWhileUnsettled,
  type renewalOf,
  stepOf,
} from "../renewing/calendar.ts";
import { isPaidUp } from "../rules/renewals.ts";

type Renewal = Effect.Success<ReturnType<typeof renewalOf>>;
type Next = MembershipLine["next"];

const isOver = ({ state }: Subscription) => state === "ended" || state === "replaced";

/** Money was taken back, and staff haven't decided what that means. */
const isPaused = (one: Subscription) =>
  one.paused && one.renews && one.replacedBy === null && !isOver(one);

/** What happens next, and whose turn it is. */
export function nextOf(
  one: Subscription,
  renewal: Renewal,
  bank: { readonly isOnItsWay: boolean; readonly mayBePaid: boolean },
): Next {
  const { paidUntil, reminders, failedAt } = one;
  if (isPaused(one)) return { what: "decide", at: null, by: "staff" };
  if (renewal.kind === "stopping") return { what: "cancel", at: paidUntil, by: "provider" };
  if (isOver(one)) return null;
  if (bank.mayBePaid) return { what: "find_out", at: null, by: "pakshi" };
  if (bank.isOnItsWay) return { what: "confirm", at: null, by: "provider" };
  if (renewal.kind === "enrolling") return { what: "enroll", at: paidUntil, by: "provider" };
  if (renewal.kind === "provider")
    return failedAt === null
      ? { what: "collect", at: paidUntil, by: "provider" }
      : { what: "collect_again", at: endsUnpaid(one), by: "provider" };
  if (renewal.kind === "held") return { what: "approve", at: paidUntil, by: "buyer" };

  const step = stepOf(one, renewal);
  if (!step) return null;
  if (step.what === "go_on" || !one.renews || one.replacedBy !== null)
    return { ...step, by: step.what === "end" ? "nobody" : "pakshi" };
  if (step.what === "end" || (renewal.kind === "by_link" && reminders > 0))
    return { what: "pay", at: endsUnpaid(one), by: "buyer" };
  return { ...step, by: step.what === "remind" ? "buyer" : "pakshi" };
}

/** Whether what they bought is open now, and until when. */
export function accessOf(
  one: Subscription,
  renewal: Renewal,
  bank: { readonly isOnItsWay: boolean; readonly isKeptOpen: boolean },
  now: number,
): MembershipLine["access"] {
  const opensAccount = one.opens !== null && one.accountId !== null;
  if (one.recordId === null && !opensAccount) return null;
  const open = (until: number | null, unlessPaid = false) =>
    ({ state: "open", until, unlessPaid }) as const;
  const shut = (state: "not_yet" | "paused" | "closed", until: number) =>
    ({ state, until, unlessPaid: false }) as const;
  /** As the account has it. */
  const openTo = ({ closesAt }: Period) => {
    const until = closesAt?.getTime() ?? null;
    return until !== null && until <= now ? shut("closed", until) : open(until, true);
  };
  if (isOver(one)) {
    const end = one.endedAt ?? one.paidUntil;
    if (one.scheduleZone === null || !opensAccount) return shut("closed", end);
    const deadline =
      one.scheduleUnsettled && one.failedAt === null
        ? (periodWhileUnsettled(one).closesAt?.getTime() ?? end)
        : endsUnpaid(one);
    return shut("closed", Math.min(end, deadline));
  }
  if (one.state === "waiting") return shut("not_yet", one.startsAt);
  if (one.pausedUntil !== null) return shut("paused", one.pausedUntil);
  // A record that the plan made stays until the plan ends, which waits for an answer.
  if (one.owedSince !== null && opensAccount) return openTo(periodOf(one));
  if (isPaidUp(one) || isPaused(one)) return open(null);
  if (bank.isKeptOpen && one.renews && one.replacedBy === null) {
    if (!opensAccount) return open(null);
    return openTo(periodWhileUnsettled(one));
  }
  if (bank.isOnItsWay) return open(null);
  if (!one.renews || one.replacedBy !== null || renewal.kind === "held") return open(one.paidUntil);
  if (opensAccount) return openTo(periodOf(one));
  return open(endsUnpaid(one), true);
}
