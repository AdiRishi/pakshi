import { audioMessages } from "../audio-messages";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { offers } from "../offers";
import { useOffer } from "../use-purchase";
import { BuyButton } from "./buy-button";

export function MapOffer({ locale }: { locale: Locale }) {
  const t = audioMessages[locale];
  const { status, buy } = useOffer(locale);
  return (
    <section
      id="map"
      aria-labelledby="map-title"
      className="grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-end"
    >
      <div>
        <h2 id="map-title">{t.map}</h2>
        <p className="mt-4 max-w-[36rem] text-lg leading-relaxed">{t.mapHint}</p>
      </div>
      <div>
        <BuyButton
          quiet
          status={status}
          locale={locale}
          onBuy={() => buy({ offer: "printed-map", visitorId: null })}
        >
          {t.buyFor(formatMoney(offers["printed-map"].amount, locale))}
        </BuyButton>
      </div>
    </section>
  );
}
