import type { RefundBalance, StaffPayment } from "@pakshi/staff";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { CopyButton } from "../components/copy-button.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { desktop } from "../inbox/inbox-data.ts";
import { formatMoney } from "../money.ts";
import { refundWarnings, saleTotals, type Sale } from "./refunds.ts";

interface HeaderProps {
  title: string;
  createdAt: number;
  children: ReactNode;
}

export function SaleHeader({ title, createdAt, children }: HeaderProps) {
  const clock = useClock();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // The list that held the focus is hidden on small screens.
    if (!desktop.matches) heading.current?.focus();
  }, []);
  return (
    <header className="flex flex-wrap items-start gap-x-6 gap-y-4 pt-2 lg:pt-4">
      <title>{title}</title>
      <div className="min-w-0 flex-1 basis-56">
        <h1 ref={heading} tabIndex={-1} className="text-xl tabular-nums outline-none lg:text-2xl">
          {title}
        </h1>
        <p className="text-muted mt-1">{formatMoment(createdAt, clock)}</p>
      </div>
      {children}
    </header>
  );
}

export function Total({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

type Taxed = Pick<StaffPayment, "tax" | "taxMode">;

export function Tax({ tax, taxMode, currency }: Taxed & { currency: string }) {
  const { t } = useTranslation();
  const amount = formatMoney(tax, currency, useLocale());
  if (taxMode === "exclusive") return <Total label={t("orders.tax")}>{amount}</Total>;
  if (tax === 0) return null;
  return (
    <div className="text-muted text-right">
      <dt className="sr-only">{t("orders.tax")}</dt>
      <dd>{t("orders.taxIncluded", { amount })}</dd>
    </div>
  );
}

export function Totals({ sale, children }: { sale: Sale; children?: ReactNode }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { amount, currency } = sale;
  const { total, giftCard, refunded, giftReturned, giftPending, retained, full } = saleTotals(sale);
  const money = (value: number) => formatMoney(value, currency, locale);
  return (
    <dl className="mt-4 ml-auto grid gap-1.5 tabular-nums sm:max-w-80">
      {children}
      <div className="flex justify-between gap-4 pt-1.5 text-base font-semibold">
        <dt>{t("terms" in sale ? "orders.paid" : "payments.total")}</dt>
        <dd>{money(total)}</dd>
      </div>
      {giftCard > 0 && (
        <>
          <Total label={t("orders.giftCard")}>{money(giftCard)}</Total>
          {amount > 0 && <Total label={t("orders.providerCharge")}>{money(amount)}</Total>}
        </>
      )}
      {refunded > 0 && <Total label={t("orders.refunded")}>{money(-refunded)}</Total>}
      {giftReturned > 0 && <Total label={t("orders.giftReturned")}>{money(-giftReturned)}</Total>}
      {giftPending ? (
        <Total label={t("orders.giftPending")}>{money(giftCard)}</Total>
      ) : (
        (refunded > 0 || full) && <Total label={t("orders.kept")}>{money(retained)}</Total>
      )}
    </dl>
  );
}

function RefundStatus({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { balance, currency } = sale;
  if (!balance) return null;
  if (balance.disputed)
    return <p className="bg-beak-wash rounded-xl p-4 text-pretty">{t("orders.refund.disputed")}</p>;
  if (balance.pending > 0) {
    return (
      <output className="bg-mist block rounded-xl p-4 text-pretty">
        {t("orders.refund.confirming", { amount: formatMoney(balance.pending, currency, locale) })}
      </output>
    );
  }
  if (balance.applying)
    return (
      <output className="bg-mist block rounded-xl p-4 text-pretty">
        {t("orders.refund.applying")}
      </output>
    );
  if (balance.overturned)
    return (
      <p className="bg-beak-wash rounded-xl p-4 text-pretty">{t("orders.refund.overturned")}</p>
    );
  return null;
}

export function RefundProgress({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  return (
    <>
      <RefundStatus sale={sale} />
      {sale.balance &&
        refundWarnings(sale.balance).map((warning) => (
          <p key={warning} className="bg-beak-wash rounded-xl p-4 text-pretty">
            {t(warning)}
          </p>
        ))}
    </>
  );
}

export function RefundLabel({ balance, currency }: { balance: RefundBalance; currency: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const money = (value: number) => formatMoney(value, currency, locale);
  function label() {
    if (balance.disputed) return t("orders.refund.dispute.pending");
    if (balance.pending) return t("orders.refund.pending", { amount: money(balance.pending) });
    if (balance.applying) return t("orders.refund.updating");
    if (balance.unconfirmed) return t("orders.refund.unconfirmedLabel");
    if (balance.failed) return t("orders.refund.failed");
    if (balance.overturned) return t("orders.refund.dispute.overturned");
    if (balance.full) return t("orders.refundedFull");
    if (balance.refunded) return t("orders.refundedPart", { amount: money(balance.refunded) });
    return null;
  }
  const text = label();
  return text && <span className="text-muted mt-1 block tabular-nums">{text}</span>;
}

export function Refunds({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const clock = useClock();
  const { balance, currency } = sale;
  if (!balance?.attempts.length) return null;
  const { giftCard } = saleTotals(sale);
  return (
    <section className="border-line mt-8 border-t pt-6">
      <h2 className="text-base">{t("orders.refund.history")}</h2>
      <ol className="divide-line mt-1 divide-y">
        {balance.attempts.map(
          ({ kind, amount, createdAt, refundId, status, applied, settled }, index) => (
            <li key={refundId ?? index} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {status === "succeeded" && !applied
                    ? t("orders.refund.updating")
                    : kind === "refund" && status === "failed" && !refundId && !settled
                      ? t("orders.refund.state.unconfirmed")
                      : t(`orders.refund.${kind === "dispute" ? "dispute" : "state"}.${status}`)}
                </p>
                <time className="text-muted text-sm" dateTime={new Date(createdAt).toISOString()}>
                  {formatMoment(createdAt, clock, "medium")}
                </time>
                {settled && (
                  <p className="text-muted text-sm">
                    {t("payments.settledBy", {
                      name: settled.by,
                      date: formatMoment(settled.at, clock, "medium"),
                    })}
                  </p>
                )}
                {refundId && <Reference label={t("orders.refundId")} value={refundId} />}
              </div>
              <span className="shrink-0 font-medium tabular-nums">
                {amount || giftCard
                  ? formatMoney(amount || giftCard, currency, locale)
                  : t("orders.refund.reversal")}
              </span>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function Reference({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-1">
      <span className="min-w-0 wrap-anywhere">{value}</span>
      <CopyButton text={value} label={t("orders.copyReference", { label })} />
    </span>
  );
}

export function References({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const references = [
    ...("orderId" in sale ? [{ label: t("orders.orderId"), value: sale.orderId }] : []),
    { label: t("payments.checkoutId"), value: sale.checkoutId },
    ...(sale.paymentId && sale.amount > 0
      ? [{ label: t("orders.paymentId"), value: sale.paymentId }]
      : []),
    ...("account" in sale && sale.account
      ? [
          { label: t("payments.provider"), value: sale.account.provider },
          { label: t("payments.account"), value: sale.account.merchant },
        ]
      : []),
    ...("recipientId" in sale && sale.recipientId
      ? [{ label: t("payments.recipientId"), value: sale.recipientId }]
      : []),
  ];
  return (
    <section>
      <h2 className="text-base">{t("orders.references")}</h2>
      <dl className="mt-1 grid gap-2">
        {references.map(({ label, value }) => (
          <div key={label + value}>
            <dt className="text-muted">{label}</dt>
            <dd>
              <Reference label={label} value={value} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
