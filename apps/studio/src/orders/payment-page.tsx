import type { StaffPayment } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, Banknote } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useSession } from "../session.ts";
import { useOpens } from "../shell/entries.ts";
import { Customer } from "./customer.tsx";
import { paymentQuery, usePaymentSearch } from "./data.ts";
import { DeliveryProblem } from "./delivery-problem.tsx";
import { References, RefundProgress, Refunds, SaleHeader, Tax, Totals } from "./receipt.tsx";
import { RefundDialog } from "./refund-dialog.tsx";
import { missingModules } from "./refunds.ts";
import { Unanswered } from "./unanswered.tsx";
import { shortId } from "./workflow.ts";

export function PaymentDetailPage() {
  const { t } = useTranslation();
  const { checkout: checkoutId } = useParams({ from: "/payments/$checkout" });
  const search = usePaymentSearch();
  const payment = useQuery(paymentQuery(checkoutId));

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pt-3 pb-16 lg:px-10 lg:pt-5">
      <Link
        to="/payments"
        search={search}
        className="text-muted -ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 lg:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("payments.back")}
      </Link>
      {payment.data ? (
        <Details key={checkoutId} payment={payment.data} />
      ) : payment.data === null ? (
        <Empty title={t("error.notFound")} help={t("error.missing")} />
      ) : payment.isError ? (
        <LoadFailed error={payment.error} retry={() => payment.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </div>
  );
}

function Details({ payment }: { payment: StaffPayment }) {
  const { t } = useTranslation();
  const opens = useOpens();
  const session = useSession();
  const [refunding, setRefunding] = useState(false);
  const {
    checkoutId,
    title,
    others,
    status,
    createdAt,
    paidAt,
    delivery,
    hasGoods,
    balance,
    tax,
    taxMode,
    settled,
  } = payment;
  const clock = useClock();
  const canRefund = can(session, "payments.refund");
  const canFindOrder = hasGoods && delivery === "done" && opens("/orders");

  return (
    <article>
      <SaleHeader title={t("payments.name", { id: shortId(checkoutId) })} createdAt={createdAt}>
        {canRefund && balance.nextKey && (
          <Button icon={<Banknote aria-hidden />} onClick={() => setRefunding(true)}>
            {t("orders.action.refund")}
          </Button>
        )}
      </SaleHeader>
      <div className="mt-6 grid gap-3 empty:hidden">
        {status !== "paid" && (
          <output className="bg-mist block rounded-xl p-4 text-pretty">
            {settled
              ? t("payments.closedBy", {
                  name: settled.by,
                  date: formatMoment(settled.at, clock, "medium"),
                })
              : t(`payments.help.${status}`)}
          </output>
        )}
        <Unanswered payment={payment} />
        <DeliveryProblem sale={payment} />
        {delivery === "pending" && !missingModules(payment, session.modules).length && (
          <output className="bg-mist block rounded-xl p-4 text-pretty">
            {t("payments.help.fulfilment")}
          </output>
        )}
        <RefundProgress sale={payment} />
      </div>
      <section className="mt-8">
        <div className="border-line flex items-baseline justify-between gap-4 border-y py-4">
          <div className="min-w-0">
            <h2 className="text-base wrap-anywhere">
              {title}
              {others > 0 && (
                <span className="text-muted font-normal">
                  {" "}
                  {t("orders.others", { count: others })}
                </span>
              )}
            </h2>
            {paidAt !== null && (
              <p className="text-muted mt-1">
                {t("payments.paidOn", { date: formatMoment(paidAt, clock, "medium") })}
              </p>
            )}
            {canFindOrder && (
              <Link
                to="/orders"
                search={{ q: checkoutId }}
                className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink mt-2 inline-block font-medium underline underline-offset-4"
              >
                {t("payments.findOrder")}
              </Link>
            )}
          </div>
          <span className="max-w-1/2 text-right font-medium">
            {balance.full && !balance.applying
              ? t("orders.refundedFull")
              : t(`payments.status.${status}`)}
          </span>
        </div>
        <Totals sale={payment}>
          <Tax tax={tax} taxMode={taxMode} currency={payment.currency} />
        </Totals>
      </section>
      <Refunds sale={payment} />
      <div className="border-line mt-8 grid gap-x-10 gap-y-8 border-t pt-6 sm:grid-cols-2">
        <Customer contact={payment.contact} />
        <References sale={payment} />
      </div>
      {refunding && <RefundDialog sale={payment} onClose={() => setRefunding(false)} />}
    </article>
  );
}
