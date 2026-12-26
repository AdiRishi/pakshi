import { nameOfThing } from "@repo/definition/values";
import { useTranslation } from "react-i18next";

import { useWords } from "../../i18n/words.ts";
import { Section } from "../../layout/page.tsx";
import { useMoney } from "../../money/names.ts";
import { words as ofMoney } from "../../money/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";

const rowClass = "flex items-baseline justify-between gap-6";

/** What was bought, and what it cost for whoever may see that. */
export function Bought({ order }: { order: Order }) {
  const { t } = useTranslation();
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const seesMoney = useCan()("payments.read");
  const { lines, discount, delivery, deliveryPrice, total, tax, refunded, isBack } = order;
  return (
    <Section title={t("orders.bought")}>
      <ul className="divide-line border-line divide-y border-y">
        {lines.map(({ id, quantity, returned, total: price, ...thing }) => (
          <li key={id} className={`${rowClass} py-3`}>
            <span className="min-w-0 wrap-anywhere">
              {nameOfThing(thing)}
              {quantity > 1 && ` × ${quantity}`}
              {returned > 0 && (
                <span className="text-muted-foreground block text-sm">
                  {t("orders.cameBack", { count: returned })}
                </span>
              )}
            </span>
            <span className="shrink-0">{money(price)}</span>
          </li>
        ))}
      </ul>
      {seesMoney && (
        <dl className="mt-3 grid gap-1.5">
          {discount && (
            <Amount label={t("orders.withCode", discount)}>−{money(discount.amount)}</Amount>
          )}
          <Amount label={delivery || t("orders.delivery")}>{money(deliveryPrice)}</Amount>
          <Amount label={<strong>{t("orders.total")}</strong>}>
            <strong>{money(total)}</strong>
          </Amount>
          {tax && <Amount label={t("orders.tax")}>{money(tax)}</Amount>}
          {refunded && (
            <Amount label={isBack ? ofPayments.standing.refunded : ofPayments.goesBack}>
              −{money(refunded)}
            </Amount>
          )}
        </dl>
      )}
    </Section>
  );
}

const Amount = ({ label, children }: { label: React.ReactNode; children: React.ReactNode }) => (
  <div className={rowClass}>
    <dt>{label}</dt>
    <dd className="shrink-0">{children}</dd>
  </div>
);
