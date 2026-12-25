import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "../components/copy-button.tsx";
import { formatRecent } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";
import type { MembershipLine, PaymentLine } from "./data.ts";
import { MembershipMark, PaymentMark } from "./marks.tsx";
import { useMoney } from "./words.ts";

const listClass = "divide-line border-line divide-y border-y";
const lineClass =
  "hover:bg-wash flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1 px-2 py-3";

/** A few payments on the page of what they belong to, each with the link for whoever has to pay. */
export function PaymentLines({ payments }: { payments: readonly PaymentLine[] }) {
  const { t } = useTranslation();
  const money = useMoney();
  const clock = useClock();
  return (
    <ul className={listClass}>
      {payments.map((payment) => (
        <li key={payment.id} className="flex items-center gap-2">
          <Link to="/payments/$id" params={{ id: payment.id }} className={lineClass}>
            <span className="font-medium wrap-anywhere">{payment.title}</span>
            <span>{money(payment.amount)}</span>
            <span className="text-muted-foreground flex-1">
              <PaymentMark payment={payment} />
            </span>
            <span className="text-muted-foreground text-sm">{formatRecent(payment.at, clock)}</span>
          </Link>
          {payment.link && (
            <CopyIcon text={payment.link} label={`${t("payments.copyLink")}: ${payment.title}`} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function MembershipLines({ memberships }: { memberships: readonly MembershipLine[] }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <ul className={listClass}>
      {memberships.map((membership) => (
        <li key={membership.id} className="flex">
          <Link to="/payments/memberships/$id" params={{ id: membership.id }} className={lineClass}>
            <span className="font-medium wrap-anywhere">{membership.title}</span>
            <span>
              {t(`memberships.every.${membership.every}`, { amount: money(membership.amount) })}
            </span>
            <span className="text-muted-foreground flex-1 text-right">
              <MembershipMark membership={membership} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
