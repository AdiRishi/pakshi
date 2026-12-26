import { CopyButton, LinkList, useFormat } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import type { MembershipLine, PaymentLine } from "./data.ts";
import { MembershipMark, PaymentMark } from "./marks.tsx";
import { useMoney } from "./names.ts";
import { words } from "./words.ts";

interface PaymentLinesProps {
  label: string;
  payments: readonly PaymentLine[];
}

/** A few payments on the page of what they belong to, each with the link for whoever has to pay. */
export function PaymentLines({ label, payments }: PaymentLinesProps) {
  const text = useWords(words);
  const { moment } = useFormat();
  const money = useMoney();
  return (
    <LinkList
      label={label}
      rows={payments.map((payment) => ({
        id: payment.id,
        label: payment.title,
        link: <Link to="/payments/$id" params={{ id: payment.id }} />,
        detail: (
          <span className="flex flex-wrap gap-x-3">
            <PaymentMark payment={payment} />
            {moment(payment.at)}
          </span>
        ),
        end: money(payment.amount),
        button: payment.link && (
          <CopyButton text={payment.link} label={text.copyLinkOf(payment.title)} />
        ),
      }))}
    />
  );
}

interface MembershipLinesProps {
  label: string;
  memberships: readonly MembershipLine[];
}

export function MembershipLines({ label, memberships }: MembershipLinesProps) {
  const text = useWords(words);
  const money = useMoney();
  return (
    <LinkList
      label={label}
      rows={memberships.map((membership) => ({
        id: membership.id,
        label: membership.title,
        link: <Link to="/payments/memberships/$id" params={{ id: membership.id }} />,
        detail: <MembershipMark membership={membership} />,
        end: text.every[membership.every](money(membership.amount)),
      }))}
    />
  );
}
