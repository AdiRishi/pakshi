import type { StaffOrder as Order } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import {
  ArrowLeft,
  Banknote,
  Ellipsis,
  LinkIcon,
  LockKeyholeOpen,
  Store,
  Truck,
  Undo2,
  User,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { useLocale } from "../i18n/index.ts";
import { formatMoney } from "../money.ts";
import { useSession } from "../session.ts";
import { useOpens } from "../shell/entries.ts";
import { ConfirmDialog, DispatchDialog, PackDialog, TrackDialog } from "./change-dialogs.tsx";
import { orderQuery, useOrderSearch } from "./data.ts";
import { DeliveryProblem, Notice } from "./delivery-problem.tsx";
import { LinkDialog } from "./link-dialog.tsx";
import { References, RefundProgress, Refunds, SaleHeader, Tax, Total, Totals } from "./receipt.tsx";
import { RefundDialog } from "./refund-dialog.tsx";
import { saleTotals, refundOutstanding } from "./refunds.ts";
import { ReturnDialog } from "./return-dialog.tsx";
import { RouteLine } from "./route-line.tsx";
import { StatusMark } from "./status-mark.tsx";
import { StockReturn } from "./stock-return.tsx";
import { addressText, beforeHandover, nextStep, returnable, returnedOf } from "./workflow.ts";

export function OrderDetailPage() {
  const { t } = useTranslation();
  const { order: orderId } = useParams({ from: "/orders/$order" });
  const search = useOrderSearch();
  const order = useQuery(orderQuery(orderId));

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pt-3 pb-16 lg:px-10 lg:pt-5">
      <Link
        to="/orders"
        search={search}
        className="text-muted -ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 lg:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("orders.back")}
      </Link>
      {order.data ? (
        <Details key={orderId} order={order.data} />
      ) : order.data === null ? (
        <Empty title={t("error.notFound")} help={t("error.missing")} />
      ) : order.isError ? (
        <LoadFailed error={order.error} retry={() => order.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </div>
  );
}

type Panel =
  | "pack"
  | "collect"
  | "dispatch"
  | "deliver"
  | "track"
  | "cancel"
  | "return"
  | "refund"
  | "link";

function Details({ order }: { order: Order }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const session = useSession();
  const opens = useOpens();
  const [panel, setPanel] = useState<Panel>();
  const { orderId, number, status, terms, amount, currency, balance, createdAt } = order;
  const { delivery } = terms;
  const money = (value: number) => formatMoney(value, currency, locale);
  const close = () => setPanel(undefined);

  const canManage = can(session, "orders.manage");
  const canLink = canManage && order.linkAvailable;
  const canTrack = canManage && status === "dispatched";
  const { full, retained } = saleTotals(order);
  const cancelling =
    beforeHandover(status) &&
    (full || (balance && balance.pending > 0 && balance.pending + balance.refunded === amount));
  const canCancel = canManage && beforeHandover(status) && !cancelling;
  const canRefund = balance?.nextKey && opens("/payments");
  const next = canManage && !cancelling ? nextStep(status, delivery.kind) : undefined;
  const canReturn = canManage && returnable(order).length > 0;

  return (
    <article>
      <SaleHeader title={t("orders.name", { number })} createdAt={createdAt}>
        <div className="flex items-center gap-1">
          {next && (
            <Button variant="primary" onClick={() => setPanel(next)}>
              {t(`orders.action.${next}`)}
            </Button>
          )}
          {canReturn && (
            <Button icon={<Undo2 aria-hidden />} onClick={() => setPanel("return")}>
              {t("orders.action.return")}
            </Button>
          )}
          {(canTrack || canLink || canRefund || canCancel) && (
            <Menu
              align="end"
              trigger={
                <IconButton label={t("orders.actions")}>
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              {canTrack && (
                <MenuItem onClick={() => setPanel("track")}>
                  <Truck aria-hidden />
                  {t(order.tracking ? "orders.action.trackAgain" : "orders.action.track")}
                </MenuItem>
              )}
              {canLink && (
                <MenuItem onClick={() => setPanel("link")}>
                  <LinkIcon aria-hidden />
                  {t("orders.action.link")}
                </MenuItem>
              )}
              {canRefund && (
                <MenuItem onClick={() => setPanel("refund")}>
                  <Banknote aria-hidden />
                  {t("orders.action.refund")}
                </MenuItem>
              )}
              {canCancel && (
                <>
                  {(canLink || canRefund) && <MenuSeparator />}
                  <MenuItem onClick={() => setPanel("cancel")}>
                    <X aria-hidden />
                    {t("orders.action.cancel")}
                  </MenuItem>
                </>
              )}
            </Menu>
          )}
        </div>
      </SaleHeader>

      <div className="mt-7">
        {status === "cancelled" ? (
          <p className="text-base font-medium">
            <StatusMark status={status} delivery={delivery.kind} />
          </p>
        ) : (
          <RouteLine order={order} />
        )}
        {(status === "returned" || status === "partiallyReturned") && (
          <p className="mt-4 font-medium">
            <StatusMark status={status} delivery={delivery.kind} />
          </p>
        )}
      </div>

      <div className="mt-6 grid gap-3 empty:hidden">
        {(status === "cancelled" || status === "returned") &&
          retained > 0 &&
          !refundOutstanding(balance) && (
            <Notice
              title={t("orders.owed", { amount: money(retained) })}
              help={t(canRefund ? "orders.owedHelp" : "orders.owedNoAccess")}
            >
              {canRefund && (
                <Button onClick={() => setPanel("refund")}>{t("orders.action.refund")}</Button>
              )}
            </Notice>
          )}
        <DeliveryProblem sale={order} />
        <RefundProgress sale={order} />
        <StockReturn order={order} />
      </div>

      <Lines order={order} />
      <Refunds sale={order} />

      <div className="border-line mt-8 grid gap-x-10 gap-y-8 border-t pt-6 sm:grid-cols-2">
        <Customer order={order} />
        <DeliveryDetails order={order} />
        <References sale={order} />
      </div>

      {panel === "pack" && <PackDialog order={order} onClose={close} />}
      {panel === "dispatch" && <DispatchDialog order={order} onClose={close} />}
      {panel === "track" && <TrackDialog order={order} onClose={close} />}
      {(panel === "collect" || panel === "deliver" || panel === "cancel") && (
        <ConfirmDialog order={order} action={panel} onClose={close} />
      )}
      {panel === "return" && <ReturnDialog order={order} onClose={close} />}
      {panel === "refund" && <RefundDialog sale={order} onClose={close} />}
      {panel === "link" && <LinkDialog orderId={orderId} onClose={close} />}
    </article>
  );
}

function Lines({ order }: { order: Order }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { terms, currency } = order;
  const { subtotal, discount, shipping, tax, taxMode } = terms;
  const money = (value: number) => formatMoney(value, currency, locale);

  return (
    <section className="mt-8">
      <h2 className="sr-only">{t("orders.items")}</h2>
      <ul className="border-line divide-line divide-y border-y">
        {terms.lines.map((line) => {
          const returned = returnedOf(order, line.variantId);
          return (
            <li key={line.variantId} className="flex gap-4 py-3.5">
              <span className="w-8 shrink-0 text-base font-medium tabular-nums">
                {t("orders.times", { quantity: line.quantity })}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base wrap-anywhere">{line.title}</span>
                {line.variantTitle && line.variantTitle !== line.title && (
                  <span className="text-muted block wrap-anywhere">{line.variantTitle}</span>
                )}
                {line.sku && <span className="text-muted block wrap-anywhere">{line.sku}</span>}
                {line.kind === "access" && (
                  <span className="text-muted mt-0.5 flex items-center gap-1.5">
                    <LockKeyholeOpen aria-hidden className="size-3.5" />
                    {t("orders.access")}
                  </span>
                )}
                {returned > 0 && (
                  <span className="text-beak-ink mt-0.5 flex items-center gap-1.5 tabular-nums">
                    <Undo2 aria-hidden className="size-3.5" />
                    {t("orders.returnedCount", { count: returned })}
                  </span>
                )}
              </span>
              <span className="text-right tabular-nums">
                <span className="block text-base">{money(line.unitPrice * line.quantity)}</span>
                {line.quantity > 1 && (
                  <span className="text-muted block">
                    {t("orders.each", { price: money(line.unitPrice) })}
                  </span>
                )}
                {line.discount > 0 && (
                  <span className="text-muted block">
                    {line.discountLabel ?? t("orders.discount")} {money(-line.discount)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <Totals sale={order}>
        <Total label={t("orders.subtotal")}>{money(subtotal)}</Total>
        {discount > 0 && <Total label={t("orders.discount")}>{money(-discount)}</Total>}
        <Total label={t(`orders.delivery.${terms.delivery.kind}`)}>
          {shipping ? money(shipping) : t("store.shipping.free")}
        </Total>
        <Tax tax={tax} taxMode={taxMode} currency={currency} />
      </Totals>
    </section>
  );
}

function Customer({ order }: { order: Order }) {
  const { t } = useTranslation();
  const { name, email, phone } = order.contact;
  const link = "decoration-ink/30 hover:decoration-ink underline underline-offset-4";
  return (
    <section>
      <h2 className="flex items-center gap-2 text-base">
        <User aria-hidden className="text-muted size-4" />
        {t("orders.customer")}
      </h2>
      <p className="mt-1 wrap-anywhere">{name}</p>
      <p className="flex items-center gap-1">
        <a href={`mailto:${email}`} className={clsx("min-w-0 wrap-anywhere", link)}>
          {email}
        </a>
        <CopyButton text={email} label={t("orders.copyEmail")} />
      </p>
      {phone && (
        <p className="flex items-center gap-1">
          <a href={`tel:${phone}`} className={clsx("min-w-0 wrap-anywhere tabular-nums", link)}>
            {phone}
          </a>
          <CopyButton text={phone} label={t("orders.copyPhone")} />
        </p>
      )}
    </section>
  );
}

function DeliveryDetails({ order }: { order: Order }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { delivery } = order.terms;
  const Icon = delivery.kind === "shipping" ? Truck : Store;
  const address = addressText(delivery, locale);
  return (
    <section>
      <h2 className="flex items-center gap-2 text-base">
        <Icon aria-hidden className="text-muted size-4" />
        {t(`orders.delivery.${delivery.kind}`)}
      </h2>
      <p className="text-muted mt-1 wrap-anywhere">{delivery.label}</p>
      {address && (
        <div className="mt-3 flex items-start gap-1">
          <address className="min-w-0 wrap-anywhere whitespace-pre-line not-italic">
            {address}
          </address>
          <CopyButton text={address} label={t("orders.copyAddress")} />
        </div>
      )}
      {order.tracking && (
        <div className="mt-3">
          <p className="text-muted">{t("orders.tracking")}</p>
          <p className="flex items-center gap-1">
            <span className="min-w-0 wrap-anywhere">{order.tracking}</span>
            <CopyButton text={order.tracking} label={t("orders.copyTracking")} />
          </p>
        </div>
      )}
    </section>
  );
}
