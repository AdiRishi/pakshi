import { Link, createFileRoute } from "@tanstack/react-router";

import { useBasket } from "../../basket";
import { quietButtonClass, QuietButton } from "../../components/account-fields";
import { BasketLink } from "../../components/basket-link";
import { PlainPage } from "../../components/plain-page";
import { formatMoney } from "../../money";
import { type CatalogueItem, getCatalogue } from "../../shop";
import { shopMessages } from "../../shop-messages";

export const Route = createFileRoute("/$locale/shop")({
  loader: async ({ context: { locale } }) => ({ locale, catalogue: await getCatalogue() }),
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const t = shopMessages[loaderData.locale];
    return {
      meta: [{ title: `${t.shop} | Weekend Walks` }, { name: "description", content: t.shopIntro }],
    };
  },
  component: Shop,
});

function Shop() {
  const { locale, catalogue } = Route.useLoaderData();
  const t = shopMessages[locale];
  const { shown, saving, update, retry } = useBasket();
  const basket = shown.status === "ready" ? shown.basket : null;
  const products = Map.groupBy(catalogue?.items ?? [], ({ productId }) => productId);
  const paying = basket?.acceptedQuoteId != null;

  function add(item: CatalogueItem) {
    update((contents) => ({
      ...contents,
      lines: contents.lines.some(({ variantId }) => variantId === item.variantId)
        ? contents.lines.map((line) =>
            line.variantId === item.variantId ? { ...line, quantity: line.quantity + 1 } : line,
          )
        : [...contents.lines, { variantId: item.variantId, quantity: 1 }],
    }));
  }

  return (
    <PlainPage
      locale={locale}
      title={t.shop}
      intro={t.shopIntro}
      aside={<BasketLink basket={basket} locale={locale} />}
    >
      {paying && (
        <p className="mb-10 max-w-[38rem] rounded-lg bg-amber-100 p-4">
          <strong>{t.paymentOpen}.</strong> {t.paymentOpenHint}{" "}
          <Link to="/$locale/basket" params={{ locale }} className="link font-bold">
            {t.basket}
          </Link>
        </p>
      )}
      {(saving === "unanswered" || saving === "refused" || shown.status === "unavailable") && (
        <div role="alert" className="mb-10 max-w-[38rem] rounded-lg bg-amber-100 p-4">
          {shown.status === "unavailable"
            ? t.basketUnavailable
            : saving === "refused"
              ? t.saveRefused
              : t.saveUnanswered}
          {saving === "unanswered" && (
            <QuietButton className="mt-3 block" onClick={retry}>
              {t.retrySave}
            </QuietButton>
          )}
        </div>
      )}
      {products.size === 0 && (
        <>
          <h2>{t.shopEmpty}</h2>
          <p className="mt-3 text-lg">{t.shopEmptyHint}</p>
        </>
      )}
      <ul>
        {[...products].map(([id, items]) => (
          <li
            key={id}
            className="border-ink/15 grid gap-x-16 gap-y-6 border-b py-10 first:pt-0 last:border-b-0 lg:grid-cols-[minmax(0,1fr)_28rem]"
          >
            <div>
              <h2 className="text-3xl!">{items[0]?.title}</h2>
              <p className="mt-3 max-w-[34rem] text-lg leading-relaxed whitespace-pre-line">
                {items[0]?.description}
              </p>
            </div>
            <ul className="grid gap-5">
              {items.map((item) => {
                const held =
                  basket?.lines.find((line) => line.variantId === item.variantId)?.quantity ?? 0;
                const recording = item.fulfilment.kind === "access";
                const soldOut = item.available === 0;
                // One account only needs a recording once.
                const full = recording ? held > 0 : held >= (item.available ?? 0);
                const name = items.length > 1 ? `${item.title}, ${item.variantTitle}` : item.title;
                return (
                  <li key={item.variantId} className="flex items-center justify-between gap-6">
                    <div>
                      <p className="text-lg">
                        <span className="font-bold tabular-nums">
                          {formatMoney(item.unitPrice, locale)}
                        </span>
                        {items.length > 1 && <span className="ml-3">{item.variantTitle}</span>}
                      </p>
                      <p className="text-slate-700">
                        {held > 0
                          ? t.inBasket(held)
                          : recording
                            ? t.recording
                            : item.available !== null &&
                              item.available > 0 &&
                              item.available <= 5 &&
                              t.left(item.available)}
                      </p>
                    </div>
                    {soldOut ? (
                      <p className="py-3 font-medium text-slate-700">{t.soldOut}</p>
                    ) : full ? (
                      <Link
                        to="/$locale/basket"
                        params={{ locale }}
                        className={`shrink-0 ${quietButtonClass}`}
                      >
                        {t.basket}
                      </Link>
                    ) : (
                      <QuietButton
                        className="shrink-0 aria-disabled:cursor-progress"
                        aria-label={t.addNamed(name)}
                        aria-disabled={saving === "pending" || shown.status !== "ready" || paying}
                        onClick={() => {
                          if (!paying) add(item);
                        }}
                      >
                        {t.add}
                      </QuietButton>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </PlainPage>
  );
}
