import { Link, createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

import { audioMessages } from "../../audio-messages";
import { audioWalks } from "../../audio-walks";
import { forgetBasket } from "../../basket";
import { OrderView } from "../../components/order-view";
import { PlainPage, primaryLinkClass } from "../../components/plain-page";
import { type Locale, isLocale } from "../../locale";
import { formatMoney } from "../../money";
import {
  type LoggedPurchase,
  noPurchases,
  readPurchases,
  updatePurchase,
  watchPurchases,
} from "../../purchase-log";
import { type PurchaseProgress, getPurchase } from "../../purchases";
import { shopMessages } from "../../shop-messages";

export const Route = createFileRoute("/$locale/checkout")({
  head: ({ params: { locale } }) => ({
    meta: [
      ...(isLocale(locale) ? [{ title: `${shopMessages[locale].purchase} | Weekend Walks` }] : []),
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CheckoutPage,
});

function CheckoutPage() {
  const { locale } = Route.useRouteContext();
  const t = shopMessages[locale];
  const purchases = useSyncExternalStore(watchPurchases, readPurchases, noPurchases);
  if (!purchases) return <PlainPage locale={locale} title={t.checkingPayment} />;
  const latest = purchases.at(-1);
  if (!latest) {
    return (
      <PlainPage locale={locale} title={t.noPurchase} intro={t.noPurchaseHint}>
        <Link to="/$locale/shop" params={{ locale }} className={primaryLinkClass}>
          {t.toShop}
        </Link>
      </PlainPage>
    );
  }
  return <Receipt key={latest.id} purchase={latest} locale={locale} />;
}

type Shown = PurchaseProgress | { status: "checking" | "missing" };

function isFinished(shown: Shown) {
  return (
    shown.status === "missing" ||
    shown.status === "expired" ||
    shown.status === "rejected" ||
    (shown.status === "paid" && shown.fulfilment === "fulfilled")
  );
}

function useProgress({ id, kind, checkoutId }: LoggedPurchase) {
  const [shown, setShown] = useState<Shown>({ status: "checking" });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 1500;
    let current = true;

    async function read() {
      let finished = false;
      try {
        const progress = await getPurchase({
          data: {
            checkoutId,
            recovery: kind === "basket" ? { quoteId: id } : { idempotencyKey: id },
          },
        });
        if (!current) return;
        setFailed(false);
        const reached = progress ?? ({ status: "missing" } as const);
        setShown(reached);
        finished = isFinished(reached);
        if (progress && finished) {
          const paid = progress.status === "paid";
          updatePurchase(id, {
            checkoutId: progress.checkoutId,
            settled: paid ? "paid" : "expired",
          });
          if (paid && kind === "basket") forgetBasket();
        }
      } catch {
        if (!current) return;
        setFailed(true);
      }
      if (finished) return;
      timer = setTimeout(check, delay);
      delay = Math.min(delay * 1.4, 15_000);
    }

    function check() {
      read().catch(reportError);
    }

    // An order moves on, and an open payment can finish in another tab.
    function recheck() {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      check();
    }

    check();
    document.addEventListener("visibilitychange", recheck);
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [id, kind, checkoutId]);

  return { shown, failed };
}

function Receipt({ purchase, locale }: { purchase: LoggedPurchase; locale: Locale }) {
  const t = shopMessages[locale];
  const { shown, failed } = useProgress(purchase);
  const { title, intro, action, order } = describe(shown, purchase, locale);
  return (
    <PlainPage
      locale={locale}
      title={title}
      intro={
        <>
          <output className="block">{intro}</output>
          {failed && (
            <p role="alert" className="mt-4 text-lg font-medium text-red-800">
              {t.statusUnavailable}
            </p>
          )}
          {action && <div className="mt-8 text-base">{action}</div>}
          {purchase.kind !== "printed-map" && "checkoutId" in shown && (
            <p className="mt-6 text-base">
              <strong>{audioMessages[locale].checkoutId}</strong>
              <span className="block select-all">{shown.checkoutId}</span>
            </p>
          )}
        </>
      }
    >
      {order && <OrderView order={order} locale={locale} />}
    </PlainPage>
  );
}

interface Description {
  title: string;
  intro: string;
  action?: ReactNode;
  order?: Extract<PurchaseProgress, { status: "paid" }>["order"];
}

function describe(shown: Shown, { kind }: LoggedPurchase, locale: Locale): Description {
  const t = shopMessages[locale];
  const home = kind === "basket" ? "/$locale/basket" : "/$locale/audio";
  const goBack = (
    <Link to={home} params={{ locale }} className={primaryLinkClass}>
      {t.startAgain}
    </Link>
  );
  switch (shown.status) {
    case "missing":
      return { title: t.purchaseMissing, intro: t.purchaseMissingHint, action: goBack };
    case "checking":
    case "pending":
      return { title: t.checkingPayment, intro: t.checkingPaymentHint };
    case "expired":
      return { title: t.paymentExpired, intro: t.paymentExpiredHint, action: goBack };
    case "rejected":
      return { title: t.paymentRefused, intro: t.paymentExpiredHint, action: goBack };
    case "ready":
      return {
        title: t.paymentUnfinished,
        intro: t.paymentUnfinishedHint,
        action: (
          <a href={shown.url} className={primaryLinkClass}>
            {t.continuePayment}
          </a>
        ),
      };
    case "paid":
      break;
  }
  if (shown.fulfilment === "pending") return { title: t.paymentReceived, intro: t.unlocking };

  const listen = (
    <Link to="/$locale/audio" params={{ locale }} className={primaryLinkClass}>
      {t.startListening}
    </Link>
  );
  if (shown.order) {
    const recordings = shown.order.terms.lines.some((line) => line.kind === "access");
    return {
      title: t.steps.placed,
      intro: t.keepOrder,
      action: recordings && (
        <Link to="/$locale/audio" params={{ locale }} className={primaryLinkClass}>
          {t.playIt}
        </Link>
      ),
      order: shown.order,
    };
  }
  if (shown.refunded > 0)
    return {
      title: t.refunded(formatMoney(shown.refunded, locale)),
      intro: "",
    };
  if (kind === "harbour-audio")
    return {
      title: t.walkReady(audioWalks["harbour-loop"].title[locale]),
      intro: t.walkReadyHint,
      action: (
        <Link
          to="/$locale/audio/$walk"
          params={{ locale, walk: "harbour-loop" }}
          className={primaryLinkClass}
        >
          {t.startListening}
        </Link>
      ),
    };
  if (kind === "library-monthly")
    return { title: t.passReady, intro: t.passReadyHint, action: listen };
  return { title: t.basketReady, intro: t.walkReadyHint, action: listen };
}
