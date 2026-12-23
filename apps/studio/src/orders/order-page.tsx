import type { StaffOrder as Order } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  Ellipsis,
  LinkIcon,
  LockKeyholeOpen,
  Store,
  Truck,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { desktop } from "../inbox/inbox-data.ts";
import { formatMoney } from "../money.ts";
import { useSession } from "../session.ts";
import { ConfirmDialog, DispatchDialog, PackDialog, TrackDialog } from "./change-dialogs.tsx";
import { expectedRefundQuery, orderQuery, useOrderSearch } from "./data.ts";
import { LinkDialog } from "./link-dialog.tsx";
import { RefundDialog } from "./refund-dialog.tsx";
import { ReturnDialog } from "./return-dialog.tsx";
import { RouteLine } from "./route-line.tsx";
import { StatusMark } from "./status-mark.tsx";
import {
  addressText,
  beforeHandover,
  nextStep,
  returnable,
  returnedOf,
  shortId,
} from "./workflow.ts";

export function OrderDetailPage() {
  const { t } = useTranslation();
  const { order: orderId } = useParams({ from: "/orders/$order" });
  const search = useOrderSearch();
  const expected = useQuery(expectedRefundQuery(orderId));
  const order = useQuery({
    ...orderQuery(orderId),
    // A refund shows here only after the provider confirms it.
    refetchInterval: ({ state }) =>
      (state.data?.refunded ?? 0) < (expected.data ?? 0) ? 5_000 : 60_000,
  });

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
        <Details key={orderId} order={order.data} expectedRefund={expected.data ?? 0} />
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

function Details({ order, expectedRefund }: { order: Order; expectedRefund: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const session = useSession();
  const heading = useRef<HTMLHeadingElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const { orderId, status, terms, amount, currency, refunded, createdAt } = order;
  const { delivery } = terms;
  const money = (value: number) => formatMoney(value, currency, locale);
  const close = () => setPanel(undefined);

  const canManage = can(session, "orders.manage");
  const canLink = canManage && order.linkAvailable;
  const canTrack = canManage && status === "dispatched";
  const canCancel = canManage && beforeHandover(status);
  const confirming = Math.max(0, expectedRefund - refunded);
  const refundable = amount - refunded - confirming;
  const canRefund =
    refundable > 0 && session.modules.includes("payments") && can(session, "payments.refund");
  const next = canManage ? nextStep(status, delivery.kind) : undefined;
  const canReturn = canManage && returnable(order).length > 0;

  useEffect(() => {
    // The list that held the focus is hidden on small screens.
    if (!desktop.matches) heading.current?.focus();
  }, []);

  return (
    <article>
      <title>{t("orders.name", { id: shortId(orderId) })}</title>
      <header className="flex flex-wrap items-start gap-x-6 gap-y-4 pt-2 lg:pt-4">
        <div className="min-w-0 flex-1 basis-56">
          <h1 ref={heading} tabIndex={-1} className="text-xl tabular-nums outline-none lg:text-2xl">
            {t("orders.name", { id: shortId(orderId) })}
          </h1>
          <p className="text-muted mt-1">{formatMoment(createdAt, locale)}</p>
        </div>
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
      </header>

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
        {(status === "cancelled" || status === "returned") && refunded + confirming < amount && (
          <Notice
            title={t("orders.owed", { amount: money(refundable) })}
            help={t(canRefund ? "orders.owedHelp" : "orders.owedNoAccess")}
          >
            {canRefund && (
              <Button onClick={() => setPanel("refund")}>{t("orders.action.refund")}</Button>
            )}
          </Notice>
        )}
        {confirming > 0 && (
          <output className="bg-mist block rounded-xl p-4 text-pretty">
            {t("orders.refund.confirming", { amount: money(confirming) })}
          </output>
        )}
        {order.stockPending && (
          <p className="bg-mist rounded-xl p-4 text-pretty">{t("orders.stockPending")}</p>
        )}
      </div>

      <Lines order={order} />

      <div className="border-line mt-8 grid gap-x-10 gap-y-8 border-t pt-6 sm:grid-cols-2">
        <DeliveryDetails order={order} />
        <References order={order} />
      </div>

      {panel === "pack" && <PackDialog order={order} onClose={close} />}
      {panel === "dispatch" && <DispatchDialog order={order} onClose={close} />}
      {panel === "track" && <TrackDialog order={order} onClose={close} />}
      {(panel === "collect" || panel === "deliver" || panel === "cancel") && (
        <ConfirmDialog order={order} action={panel} onClose={close} />
      )}
      {panel === "return" && <ReturnDialog order={order} onClose={close} />}
      {panel === "refund" && <RefundDialog order={order} refundable={refundable} onClose={close} />}
      {panel === "link" && <LinkDialog orderId={orderId} onClose={close} />}
    </article>
  );
}

function Notice({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <section className="bg-beak-wash flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-beak-ink text-sm">{title}</h2>
        <p className="mt-1 text-pretty">{help}</p>
      </div>
      {children}
    </section>
  );
}

function Lines({ order }: { order: Order }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { terms, currency, amount, refunded } = order;
  const { subtotal, discount, shipping, tax, taxMode, giftCard } = terms;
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
                {line.variantTitle && (
                  <span className="text-muted block wrap-anywhere">{line.variantTitle}</span>
                )}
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
                {line.discount !== undefined && line.discount > 0 && (
                  <span className="text-muted block">
                    {line.discountLabel ?? t("orders.discount")} {money(-line.discount)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="mt-4 ml-auto grid gap-1.5 tabular-nums sm:max-w-72">
        <Total label={t("orders.subtotal")}>{money(subtotal)}</Total>
        {discount > 0 && <Total label={t("orders.discount")}>{money(-discount)}</Total>}
        <Total label={t(`orders.delivery.${terms.delivery.kind}`)}>
          {shipping ? money(shipping) : t("store.shipping.free")}
        </Total>
        {taxMode === "exclusive" && <Total label={t("orders.tax")}>{money(tax)}</Total>}
        {giftCard > 0 && <Total label={t("orders.giftCard")}>{money(-giftCard)}</Total>}
        <div className="flex justify-between gap-4 pt-1.5 text-base font-semibold">
          <dt>{t("orders.paid")}</dt>
          <dd>{money(amount)}</dd>
        </div>
        {taxMode === "inclusive" && tax > 0 && (
          <div className="text-muted text-right">
            <dt className="sr-only">{t("orders.tax")}</dt>
            <dd>{t("orders.taxIncluded", { amount: money(tax) })}</dd>
          </div>
        )}
        {refunded > 0 && (
          <>
            <Total label={t("orders.refunded")}>{money(-refunded)}</Total>
            <Total label={t("orders.kept")}>{money(amount - refunded)}</Total>
          </>
        )}
      </dl>
    </section>
  );
}

function Total({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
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

function References({ order }: { order: Order }) {
  const { t } = useTranslation();
  const references = [
    { label: t("orders.orderId"), value: order.orderId },
    { label: t("orders.paymentId"), value: order.paymentId },
    ...order.refunds.map(({ refundId }) => ({ label: t("orders.refundId"), value: refundId })),
  ];
  return (
    <section>
      <h2 className="text-base">{t("orders.references")}</h2>
      <dl className="mt-1 grid gap-2">
        {references.map(({ label, value }) => (
          <div key={value}>
            <dt className="text-muted">{label}</dt>
            <dd className="flex items-center gap-1">
              <span className="min-w-0 wrap-anywhere">{value}</span>
              <CopyButton text={value} label={t("orders.copyReference", { label })} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
