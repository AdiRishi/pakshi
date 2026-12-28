import { LinkList, Loaded, Mark, useFormat, useUi, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { Page } from "../../shell/page.tsx";
import { useCountryName } from "../../shop/countries.ts";
import { marketsQuery, type Market } from "../../shop/pricing/data.ts";
import { useMarketName } from "../../shop/pricing/use-market-name.ts";
import { useBackToSettings } from "../back.tsx";
import { words } from "./words.ts";

const tones: Record<Market["state"], Tone> = {
  selling: "good",
  partly: "waiting",
  not_selling: "bad",
};

export function MarketMark({ market: { isOpen, state } }: { market: Market }) {
  const text = useWords(words);
  if (!isOpen) return <Mark>{text.states.closed}</Mark>;
  return <Mark tone={tones[state]}>{text.states[state]}</Mark>;
}

export function MarketsPage() {
  const text = useWords(words);
  const { language } = useUi();
  const { number } = useFormat();
  const marketName = useMarketName();
  const countryName = useCountryName();
  const list = new Intl.ListFormat(language);
  return (
    <Page
      title={text.title}
      facts={text.about}
      back={useBackToSettings()}
      mainAction={{
        label: text.add,
        icon: <Plus aria-hidden />,
        link: <Link to="/settings/markets/new" />,
      }}
    >
      <Loaded from={useQuery(marketsQuery)}>
        {(markets) => (
          <div className="max-w-3xl">
            <LinkList
              label={text.title}
              rows={markets.map((market) => ({
                id: market.id,
                label: marketName(market),
                detail: [
                  list.format(market.countries.map(({ country }) => countryName(country))),
                  market.currency,
                  market.priced < market.published &&
                    text.pricedOf(number(market.priced), number(market.published)),
                ]
                  .filter(Boolean)
                  .join(" · "),
                end: <MarketMark market={market} />,
                link: <Link to="/settings/markets/$id" params={{ id: market.id }} />,
              }))}
            />
          </div>
        )}
      </Loaded>
    </Page>
  );
}
