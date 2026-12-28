import {
  type Action,
  Empty,
  LinkList,
  Loaded,
  Mark,
  Notice,
  Page,
  PageTabs,
  Section,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { canBookWith, couriersQuery } from "../../shop/couriers/data.ts";
import { useMarketName, usualMarket, inMarket } from "../../shop/markets.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { words as courierWords } from "./courier-words.ts";
import { gapsIn, reachOf } from "./coverage.ts";
import {
  byMarketQuery,
  type Delivery,
  type MarketDeliveries,
  placeFormQuery,
  useShipping,
  type Zone,
  zonesQuery,
} from "./data.ts";
import { useProblemOf } from "./problem.ts";
import { TryAddress } from "./try-address.tsx";
import { usePriceText } from "./use-price-text.ts";
import { words } from "./words.ts";

export function DeliveriesPage() {
  const text = useWords(words);
  const back = useBackToSettings();
  const { market: chosen = usualMarket } = getRouteApi("/studio/settings/delivery/").useSearch();
  const markets = useQuery(byMarketQuery);
  const zones = useQuery(zonesQuery);
  if (!markets.data || !zones.data)
    return (
      <Page title={text.title} back={back}>
        <Loaded from={markets.data ? zones : markets}>{() => null}</Loaded>
      </Page>
    );
  const market = markets.data.find(({ id }) => id === chosen);
  if (!market) return <NotFound />;
  return <MarketPage key={market.id} markets={markets.data} market={market} zones={zones.data} />;
}

interface MarketPageProps {
  markets: readonly MarketDeliveries[];
  market: MarketDeliveries;
  zones: readonly Zone[];
}

function MarketPage({ markets, market, zones }: MarketPageProps) {
  const text = useWords(words);
  const back = useBackToSettings();
  const marketName = useMarketName();
  const seesAmounts = useCan()("payments.read");
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    link: <Link to="/settings/delivery/new" search={inMarket(market)} />,
  };
  return (
    <Page
      title={text.title}
      back={back}
      {...(seesAmounts && { mainAction: add })}
      {...(seesAmounts &&
        market.deliveries.length > 0 && { aside: <TryAddress market={market} /> })}
      {...(markets.length > 1 && {
        tabs: (
          <PageTabs
            label={text.markets}
            links={markets.map((one) => ({
              label: marketName(one),
              link: (
                <Link
                  to="/settings/delivery"
                  search={inMarket(one)}
                  activeOptions={{ exact: true, includeSearch: true }}
                />
              ),
            }))}
          />
        ),
      })}
    >
      <Ways market={market} zones={zones} />
      <Zones markets={markets} zones={zones} />
      <WithCourier />
    </Page>
  );
}

/** Gives a function that writes countries and zones in one line. */
function usePlaceNames(zones: readonly Zone[]) {
  const { language } = useUi();
  const countryName = useCountryName();
  const list = new Intl.ListFormat(language);
  return (places: readonly string[]) =>
    list.format(
      places.map((place) => zones.find(({ id }) => id === place)?.name ?? countryName(place)),
    );
}

function Ways({ market, zones }: Omit<MarketPageProps, "markets">) {
  const text = useWords(words);
  const money = useMoney();
  const seesAmounts = useCan()("payments.read");
  const [language] = useSite().languages;
  const list = usePlaceNames(zones);
  const priceText = usePriceText();
  const shipping = useShipping();
  const problemOf = useProblemOf(shipping);
  const { deliveries, countries } = market;
  if (!deliveries.length) return <Empty title={text.none}>{text.noneWhy}</Empty>;

  const working = deliveries.filter((one) => !problemOf(one));
  const gaps = gapsIn(working, zones, countries);
  const addFor = (place: string): Action => ({
    label: text.addFor(list([place])),
    link: <Link to="/settings/delivery/new" search={{ ...inMarket(market), to: place }} />,
  });
  const placeOf = ({ collects, location, goesTo, notTo }: Delivery) => {
    if (!collects) return text.goesTo(list(goesTo), list(notTo));
    const name = shipping.locations.find(({ id }) => id === location)?.name;
    return name === undefined ? text.collected : text.collectedAt(name);
  };
  const courierOf = ({ carrier }: Delivery) => {
    const courier = shipping.couriers?.couriers.find(({ id }) => id === carrier?.courier);
    return carrier && courier && text.byCourier(courier.title, carrier.service);
  };
  return (
    <>
      {gaps.countries.length > 0 && (
        <Notice tone="waiting" actions={seesAmounts ? gaps.countries.slice(0, 1).map(addFor) : []}>
          {text.missing(list(gaps.countries))}
        </Notice>
      )}
      {gaps.zones.map(({ id, name, countries: [country = ""] }) => (
        <Notice key={id} tone="waiting" actions={seesAmounts ? [addFor(id)] : []}>
          {text.leftOut(name, list([country]))}
        </Notice>
      ))}
      {gaps.partly.length > 0 && <Notice>{text.partly(list(gaps.partly))}</Notice>}
      <LinkList
        label={text.title}
        rows={deliveries.map((delivery) => {
          const { id, name, freeFrom, carrier, price } = delivery;
          const problem = problemOf(delivery);
          return {
            id,
            label: name[language] ?? "",
            detail: (
              <>
                {[
                  placeOf(delivery),
                  courierOf(delivery),
                  seesAmounts && freeFrom && text.freeFrom(money(freeFrom)),
                ]
                  .filter(Boolean)
                  .join(". ")}
                {problem && (
                  <span className="text-foreground mt-1 block whitespace-normal">
                    <span className="sr-only">{text.isOff} </span>
                    <Problem>{problem}</Problem>
                  </span>
                )}
              </>
            ),
            end: carrier?.charge === "carrier" ? text.courierPrice : priceText(price),
            link: <Link to="/settings/delivery/$id" params={{ id }} />,
          };
        })}
      />
    </>
  );
}

/** Longer than a mark may be, so it can take a second line. */
const Problem = ({ children }: { children: string }) => (
  <span className="flex items-start gap-1.5">
    <span aria-hidden className="bg-destructive mt-1.5 size-2 shrink-0 rounded-full" />
    <span className="min-w-0">{children}</span>
  </span>
);

function Zones({ markets, zones }: Omit<MarketPageProps, "market">) {
  const text = useWords(words);
  const uses = (zone: Zone) =>
    markets
      .flatMap(({ deliveries }) => deliveries)
      .filter((one) => ["named", "around"].includes(reachOf(one, zone, zones) ?? "")).length;
  return (
    <Section
      title={text.zones}
      description={text.zonesWhy}
      action={{
        label: text.addZone,
        icon: <Plus aria-hidden />,
        link: <Link to="/settings/delivery/zones/new" />,
      }}
    >
      {zones.length > 0 && (
        <LinkList
          label={text.zones}
          rows={zones.map((zone) => ({
            id: zone.id,
            label: zone.name,
            detail: <WhatIsIn zone={zone} />,
            end: text.used(uses(zone)),
            link: <Link to="/settings/delivery/zones/$id" params={{ id: zone.id }} />,
          }))}
        />
      )}
    </Section>
  );
}

/** What a shop has said about sending with the couriers of its site. */
function WithCourier() {
  const text = useWords(courierWords);
  const { states } = useWords(settingsWords);
  const { language } = useUi();
  const { data } = useQuery({ ...couriersQuery, enabled: Boolean(useSite().shop?.hasCouriers) });
  if (!data?.couriers.length) return null;
  const { couriers, sender, boxes } = data;
  const broken = couriers.find((courier) => !canBookWith(courier));
  const list = new Intl.ListFormat(language);
  return (
    <Section title={text.title}>
      <LinkList
        label={text.title}
        rows={[
          {
            id: "courier",
            label: list.format(couriers.map(({ title }) => title)),
            detail: [
              sender && text.sentFrom([sender.line1, sender.city].join(", ")),
              boxes.length > 0 && text.boxCount(list.format(boxes.map(({ name }) => name))),
            ]
              .filter(Boolean)
              .join(". "),
            end: broken ? (
              <Mark tone="bad">{states[broken.state]}</Mark>
            ) : (
              !sender && <Mark tone="waiting">{text.noSender}</Mark>
            ),
            link: <Link to="/settings/delivery/courier" />,
          },
        ]}
      />
    </Section>
  );
}

/** So many postcodes are quick to read. */
const mostPostcodes = 6;

function WhatIsIn({ zone: { countries, regions, postcodes } }: { zone: Zone }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { language } = useUi();
  const list = usePlaceNames([]);
  const [country = ""] = countries;
  const { data } = useQuery({ ...placeFormQuery(country), enabled: regions.length > 0 });
  const named = data?.regions.filter(({ code }) => regions.includes(code)) ?? [];
  return [
    list(countries),
    new Intl.ListFormat(language).format(named.map(({ name }) => name)),
    postcodes.length > mostPostcodes
      ? text.postcodeCount(number(postcodes.length))
      : postcodes.length > 0 && text.postcodes(postcodes.join(", ")),
  ]
    .filter(Boolean)
    .join(". ");
}
