import { useTranslation } from "react-i18next";

import { Mark, type Tone } from "../components/mark.tsx";
import { nameDay } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";
import type { MembershipLine, PaymentLine } from "./data.ts";
import { useMoney } from "./words.ts";

const paymentTones: Record<PaymentLine["standing"], Tone> = {
  open: "attention",
  started: "off",
  later: "waiting",
  processing: "waiting",
  paid: "good",
  refunded: "off",
  mistaken: "off",
  failed: "bad",
  cancelled: "off",
};

/** Where a payment stands, and that it is a test. */
export function PaymentMark({
  payment: { standing, refunded, isBack, isTest },
}: {
  payment: Pick<PaymentLine, "standing" | "refunded" | "isBack" | "isTest">;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <Tested isTest={isTest}>
      <Mark tone={refunded && !isBack ? "waiting" : paymentTones[standing]}>
        {standing === "paid" && refunded
          ? t(isBack ? "payments.partBack" : "payments.partGoesBack", { amount: money(refunded) })
          : standing === "refunded" && !isBack
            ? t("payments.goesBack")
            : t(`payments.standing.${standing}`)}
      </Mark>
    </Tested>
  );
}

const membershipTones: Record<MembershipLine["state"], Tone> = {
  waiting: "waiting",
  active: "good",
  failing: "bad",
  paused: "attention",
  stopped: "attention",
  over: "off",
};

/** Where a membership stands, and the day when that changes. */
export function MembershipMark({
  membership: { state, at, isTest },
}: {
  membership: Pick<MembershipLine, "state" | "at" | "isTest">;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  return (
    <Tested isTest={isTest}>
      <Mark tone={membershipTones[state]}>
        {t(`memberships.state.${state}`, { when: nameDay(at, clock) })}
      </Mark>
    </Tested>
  );
}

function Tested({ isTest, children }: { isTest: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  if (!isTest) return children;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      {children}
      <span className="bg-beak-wash text-beak-ink rounded px-1.5 text-sm">
        {t("payments.test")}
      </span>
    </span>
  );
}
