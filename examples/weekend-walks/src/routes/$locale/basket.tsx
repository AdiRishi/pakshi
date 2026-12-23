import { Link, createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { useBasket } from "../../basket";
import { QuietButton } from "../../components/account-fields";
import { BasketForm } from "../../components/basket-form";
import { OrderReview } from "../../components/order-review";
import { PlainPage, primaryLinkClass } from "../../components/plain-page";
import { type Quote, getCatalogue } from "../../shop";
import { shopMessages } from "../../shop-messages";

export const Route = createFileRoute("/$locale/basket")({
  loader: async ({ context: { locale } }) => ({ locale, catalogue: await getCatalogue() }),
  head: ({ loaderData }) => ({
    meta: [
      ...(loaderData
        ? [{ title: `${shopMessages[loaderData.locale].basket} | Weekend Walks` }]
        : []),
      { name: "robots", content: "noindex" },
    ],
  }),
  component: BasketPage,
});

function BasketPage() {
  const { locale, catalogue } = Route.useLoaderData();
  const t = shopMessages[locale];
  const store = useBasket();
  const { shown, reload } = store;
  const [quote, setQuote] = useState<Quote | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (shown.status !== "ready") {
    return (
      <PlainPage locale={locale} title={t.basket}>
        {shown.status === "loading" ? (
          <output className="late block text-lg">{t.basketLoading}</output>
        ) : (
          <>
            <p role="alert" className="mb-6 text-lg">
              {t.basketUnavailable}
            </p>
            <QuietButton onClick={reload}>{t.retrySave}</QuietButton>
          </>
        )}
      </PlainPage>
    );
  }

  const { basket } = shown;
  if (basket?.acceptedQuoteId) {
    return (
      <PlainPage locale={locale} title={t.basket}>
        <OrderReview
          quoteId={basket.acceptedQuoteId}
          locale={locale}
          onChange={() => {
            setQuote(null);
            reload();
          }}
        />
      </PlainPage>
    );
  }
  if (!basket || basket.lines.length === 0 || !catalogue) {
    return (
      <PlainPage locale={locale} title={t.basketEmpty}>
        <Link to="/$locale/shop" params={{ locale }} className={primaryLinkClass}>
          {t.toShop}
        </Link>
      </PlainPage>
    );
  }
  if (quote && quote.revision === basket.revision) {
    return (
      <PlainPage locale={locale} title={t.yourOrder} intro={t.yourOrderHint}>
        <OrderReview
          quoteId={quote.id}
          quote={quote}
          locale={locale}
          onChange={(reason) => {
            setNotice(reason ?? null);
            setQuote(null);
            reload();
          }}
        />
      </PlainPage>
    );
  }
  return (
    <PlainPage locale={locale} title={t.basket}>
      <BasketForm
        basket={basket}
        catalogue={catalogue}
        store={store}
        locale={locale}
        notice={notice}
        onNotice={setNotice}
        onReady={setQuote}
      />
    </PlainPage>
  );
}
