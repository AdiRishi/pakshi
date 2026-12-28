import { Mark, type Tone } from "@repo/ui";
import type { ReactNode } from "react";

import { nameDay } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import type { MembershipLine, PaymentLine, PayoutLine } from "./data.ts";
import { words as ofMemberships } from "./membership-words.ts";
import { useMoney } from "./names.ts";
import { words as ofPayment } from "./payment-words.ts";
import { words } from "./words.ts";

const paymentTones: Record<PaymentLine["standing"], Tone> = {
  open: "waiting",
  started: "neutral",
  later: "neutral",
  processing: "neutral",
  paid: "good",
  refunded: "neutral",
  mistaken: "neutral",
  failed: "bad",
  cancelled: "neutral",
};

interface PaymentMarkProps {
  payment: Pick<PaymentLine, "standing" | "refunded" | "isBack" | "isUnsure" | "isTest">;
}

/** Where a payment stands, and that it is a test. */
export function PaymentMark({
  payment: { standing, refunded, isBack, isUnsure, isTest },
}: PaymentMarkProps) {
  const text = useWords(words);
  const money = useMoney();
  return (
    <Tested isTest={isTest}>
      <Mark tone={isUnsure ? "waiting" : paymentTones[standing]}>
        {isUnsure
          ? text.unsure
          : standing === "paid" && refunded
            ? (isBack ? text.partBack : text.partGoesBack)(money(refunded))
            : standing === "refunded" && !isBack
              ? text.goesBack
              : text.standing[standing]}
      </Mark>
    </Tested>
  );
}

const membershipTones: Record<MembershipLine["state"], Tone> = {
  waiting: "neutral",
  active: "good",
  failing: "bad",
  paused: "waiting",
  on_a_break: "neutral",
  held: "waiting",
  paid_up: "good",
  stopped: "neutral",
  over: "neutral",
};

interface MembershipMarkProps {
  membership: Pick<MembershipLine, "state" | "at" | "isTest" | "renewal" | "next">;
}

/** Where a membership stands, and the day when that changes. */
export function MembershipMark({
  membership: { state, at, isTest, renewal, next },
}: MembershipMarkProps) {
  const text = useWords(words);
  const own = useWords(ofMemberships);
  const clock = useClock();
  const when = nameDay(at, clock);
  const isUnpaid = state === "active" && next?.what === "pay" && next.at !== null;
  const isUnsettled = next?.what === "find_out";
  const waits = isUnpaid || isUnsettled || renewal === "enrolling" || renewal === "stopping";
  return (
    <Tested isTest={isTest}>
      <Mark tone={waits ? "waiting" : membershipTones[state]}>
        {isUnsettled
          ? own.mayBePaid
          : isUnpaid
            ? own.unpaid(nameDay(next.at, clock))
            : renewal === "enrolling" && state === "active"
              ? own.unconfirmed(when)
              : text.membershipState[state](when)}
      </Mark>
    </Tested>
  );
}

const payoutTones: Record<PayoutLine["state"], Tone> = {
  reported: "neutral",
  arrived: "good",
  missing: "waiting",
  failed: "bad",
};

/** Whether a payout is in the bank account, and who says so. */
export function PayoutMark({ state }: Pick<PayoutLine, "state">) {
  const { payoutState } = useWords(ofPayment);
  return <Mark tone={payoutTones[state]}>{payoutState[state]}</Mark>;
}

function Tested({ isTest, children }: { isTest: boolean; children: ReactNode }) {
  const text = useWords(words);
  if (!isTest) return children;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-3">
      {children}
      <Mark tone="waiting">{text.test}</Mark>
    </span>
  );
}
