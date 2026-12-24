import { Link, createFileRoute } from "@tanstack/react-router";

import { useBasket } from "../../basket";
import { quietButtonClass, QuietButton } from "../../components/account-fields";
import { BasketLink } from "../../components/basket-link";
import { PlainPage } from "../../components/plain-page";
import { formatMoney } from "../../money";
import { publishedPhoto } from "../../photo";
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
  const products = catalogue?.products ?? [];
  const paying = basket?.acceptedQuoteId != null;

  function add(chosen: CatalogueItem["id"]) {
    update((contents) => ({
      ...contents,
      lines: contents.lines.some(({ variantId }) => variantId === chosen)
        ? contents.lines.map((line) =>
            line.variantId === chosen ? { ...line, quantity: line.quantity + 1 } : line,
          )
        : [...contents.lines, { variantId: chosen, quantity: 1 }],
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
      {products.length === 0 && (
        <>
          <h2>{t.shopEmpty}</h2>
          <p className="mt-3 text-lg">{t.shopEmptyHint}</p>
        </>
      )}
      <ul>
        {products.map(({ id, title, description, images: [image], variants }) => (
          <li
            key={id}
            className="border-ink/15 grid gap-x-16 gap-y-6 border-b py-10 first:pt-0 last:border-b-0 lg:grid-cols-[minmax(0,1fr)_28rem]"
          >
            <div>
              {image && (
                <img
                  {...publishedPhoto(image)}
                  alt={image.alt}
                  sizes="(min-width: 38rem) 34rem, 90vw"
                  className="mb-6 aspect-[3/2] w-full max-w-[34rem] rounded-2xl object-cover"
                />
              )}
              <h2 className="text-3xl!">{title}</h2>
              <p className="mt-3 max-w-[34rem] text-lg leading-relaxed whitespace-pre-line">
                {description}
              </p>
            </div>
            <ul className="grid content-start gap-5">
              {variants.map((item) => {
                const held =
                  basket?.lines.find((line) => line.variantId === item.id)?.quantity ?? 0;
                const recording = item.fulfilment.kind === "access";
                const soldOut = item.available === 0;
                // One account only needs a recording once.
                const full = recording ? held > 0 : held >= (item.available ?? 0);
                const several = variants.length > 1;
                const name = several ? `${title}, ${item.title}` : title;
                return (
                  <li key={item.id} className="flex items-center justify-between gap-6">
                    <div>
                      <p className="text-lg">
                        <span className="font-bold tabular-nums">
                          {formatMoney(item.unitPrice, locale)}
                        </span>
                        {several && <span className="ml-3">{item.title}</span>}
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
                          if (!paying) add(item.id);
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
