import type { Order } from "@pakshi/orders";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { QuietButton } from "../../components/account-fields";
import { OrderView } from "../../components/order-view";
import { PlainPage, primaryLinkClass } from "../../components/plain-page";
import { isLocale } from "../../locale";
import { readOrderKey } from "../../order-key";
import { readPurchases } from "../../purchase-log";
import { getOrder, getOrders } from "../../purchases";
import { shopMessages } from "../../shop-messages";

export const Route = createFileRoute("/$locale/order")({
  head: ({ params: { locale } }) => ({
    meta: [
      ...(isLocale(locale) ? [{ title: `${shopMessages[locale].order} | Weekend Walks` }] : []),
      { name: "robots", content: "noindex" },
    ],
  }),
  component: OrderPage,
});

interface Found {
  status: "found";
  orders: readonly Order[];
  /** The visitor opened a private link that no longer works. */
  refused: boolean;
}

type Shown = Found | { status: "loading" | "unavailable" };

async function findOrders(): Promise<Found> {
  const key = readOrderKey();
  const checkoutIds = readPurchases()
    .filter(({ kind }) => kind === "printed-map" || kind === "basket")
    .flatMap(({ checkoutId }) => checkoutId ?? [])
    .toReversed()
    .slice(0, 20);
  const [linked, own] = await Promise.all([
    key && getOrder({ data: key }),
    checkoutIds.length > 0 ? getOrders({ data: { checkoutIds } }) : [],
  ]);
  return {
    status: "found",
    orders: linked ? [linked, ...own.filter(({ orderId }) => orderId !== linked.orderId)] : own,
    refused: key !== null && !linked,
  };
}

function OrderPage() {
  const { locale } = Route.useRouteContext();
  const t = shopMessages[locale];
  const [found, setFound] = useState<Shown>({ status: "loading" });

  useEffect(() => {
    let current = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      findOrders()
        .then((orders) => current && setFound(orders))
        // Keep showing an order that already loaded.
        .catch(
          () =>
            current &&
            setFound((shown) => (shown.status === "found" ? shown : { status: "unavailable" })),
        );
    };
    if (found.status === "loading") load();
    document.addEventListener("visibilitychange", load);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", load);
    };
  }, [found]);

  if (found.status !== "found") {
    return (
      <PlainPage locale={locale} title={t.order}>
        {found.status === "loading" ? (
          <output className="late block text-lg">{t.orderLoading}</output>
        ) : (
          <>
            <p role="alert" className="mb-6 text-lg">
              {t.orderUnavailable}
            </p>
            <QuietButton onClick={() => setFound({ status: "loading" })}>{t.retrySave}</QuietButton>
          </>
        )}
      </PlainPage>
    );
  }

  const { orders, refused } = found;
  const title = refused ? t.orderMissing : orders.length === 0 ? t.orderNone : null;
  return (
    <PlainPage
      locale={locale}
      title={title ?? (orders.length > 1 ? t.orders : t.order)}
      intro={refused ? t.orderMissingHint : orders.length === 0 && t.orderNoneHint}
    >
      {orders.length === 0 ? (
        <Link to="/$locale/shop" params={{ locale }} className={primaryLinkClass}>
          {t.toShop}
        </Link>
      ) : (
        <ul>
          {orders.map((order) => (
            <li
              key={order.orderId}
              className="border-ink/15 border-b pb-14 not-first:pt-14 last:border-b-0 last:pb-0"
            >
              <OrderView order={order} locale={locale} />
            </li>
          ))}
        </ul>
      )}
    </PlainPage>
  );
}
