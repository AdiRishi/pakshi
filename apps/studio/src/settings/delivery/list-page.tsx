import { Empty, LinkList, Loaded, Mark, Notice, Page, Section, useFormat, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { canBookWith, couriersQuery } from "../../shop/couriers/data.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { words as courierWords } from "./courier-words.ts";
import { deliveriesQuery, type Delivery, placeFormQuery, type Zone, zonesQuery } from "./data.ts";
import { usePriceText } from "./use-price-text.ts";
import { words } from "./words.ts";

export function DeliveriesPage() {
  const text = useWords(words);
  const deliveries = useQuery(deliveriesQuery);
  const zones = useQuery(zonesQuery);
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    link: <Link to="/settings/delivery/new" />,
  };
  return (
    <Page title={text.title} back={useBackToSettings()} mainAction={add}>
      <Loaded from={zones}>
        {(named) => (
          <div className="grid max-w-3xl gap-8">
            <Loaded from={deliveries}>{(all) => <Ways deliveries={all} zones={named} />}</Loaded>
            <Zones zones={named} />
            <WithCourier />
          </div>
        )}
      </Loaded>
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

function Ways({ deliveries, zones }: { deliveries: readonly Delivery[]; zones: readonly Zone[] }) {
  const text = useWords(words);
  const { money } = useFormat();
  const { shop, languages } = useSite();
  const list = usePlaceNames(zones);
  const priceText = usePriceText();
  if (!deliveries.length) return <Empty title={text.none}>{text.noneWhy}</Empty>;
  const reached = new Set(
    deliveries.flatMap(({ goesTo }) =>
      goesTo.flatMap((place) => zones.find(({ id }) => id === place)?.countries ?? [place]),
    ),
  );
  const missing = (shop?.deliverTo ?? []).filter((country) => !reached.has(country));
  return (
    <div className="grid gap-5">
      {missing.length > 0 && <Notice tone="waiting">{text.missing(list(missing))}</Notice>}
      <LinkList
        label={text.title}
        rows={deliveries.map(({ id, name, collects, goesTo, notTo, price, freeFrom }) => ({
          id,
          label: name[languages[0]] ?? "",
          detail: [
            collects ? text.collected : text.goesTo(list(goesTo), list(notTo)),
            freeFrom && text.freeFrom(money(...freeFrom.$money)),
          ]
            .filter(Boolean)
            .join(". "),
          end: priceText(price),
          link: <Link to="/settings/delivery/$id" params={{ id }} />,
        }))}
      />
    </div>
  );
}

function Zones({ zones }: { zones: readonly Zone[] }) {
  const text = useWords(words);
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
  const { data } = useQuery({ ...couriersQuery, enabled: useCan()("orders.fulfil") });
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
      : postcodes.join(", "),
  ]
    .filter(Boolean)
    .join(". ");
}
