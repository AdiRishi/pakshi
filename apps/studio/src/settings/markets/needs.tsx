import { productsCollection } from "@repo/definition";
import { Button, Section, TextLink, useFormat, useUi, type Action } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { useCountryName } from "../../shop/countries.ts";
import { inMarket } from "../../shop/markets.ts";
import type { Market } from "../../shop/pricing/data.ts";
import { unpricedProducts } from "../../shop/products/availability-filter.ts";
import { FillPrices } from "./fill-prices.tsx";
import { words } from "./words.ts";

type Level = "good" | "some" | "missing";
const icons: Record<Level, ReactNode> = {
  good: <CircleCheck aria-hidden className="text-success" />,
  some: <TriangleAlert aria-hidden className="text-warning" />,
  missing: <CircleAlert aria-hidden className="text-destructive" />,
};

interface NeedProps {
  level: Level;
  title: string;
  action?: Action | undefined;
  /** Where somebody else can put it right. */
  who?: string | false;
  children: ReactNode;
}

const Need = ({ level, title, action, who, children }: NeedProps) => (
  <li className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
    <span className="mt-0.5 [&>svg]:size-4">{icons[level]}</span>
    <div className="min-w-0 flex-1 basis-56 text-pretty">
      <p className="font-medium">{title}</p>
      <div className="text-muted-foreground">
        {children} {who}
      </div>
    </div>
    {action && <Button {...action} />}
  </li>
);

/** Everything without which a buyer in this market can't order, each with the way to put it right. */
export function Needs({ market, usual }: { market: Market; usual: string }) {
  const text = useWords(words);
  const { language } = useUi();
  const { number } = useFormat();
  const mayOpen = useMayOpen();
  const countryName = useCountryName();
  const [isFilling, setIsFilling] = useState(false);
  const { countries, priced, published, online, cash, currency } = market;

  const named = (wanted: readonly Market["countries"][number][]) =>
    list.format(wanted.map(({ country }) => countryName(country)));
  const reachedBy = (how: Market["countries"][number]["delivery"]) =>
    countries.filter(({ delivery }) => delivery === how);
  const [none, part, collect] = [reachedBy("none"), reachedBy("part"), reachedBy("collect")];
  const list = new Intl.ListFormat(language);
  const regions = countries.flatMap((country) => country.regions);
  const untaxedCountries = countries.filter(({ tax }) => tax === null);
  const untaxed = [
    ...untaxedCountries.map(({ country, provider }) => ({
      place: country,
      name: countryName(country),
      provider,
    })),
    ...regions.filter(({ tax }) => tax === null),
  ];
  const unrated = untaxed.filter(({ provider }) => !provider);
  const stuck = untaxed.filter(({ provider }) => provider);
  const [firstUnrated] = unrated;
  const noCountry = (some: readonly object[]) => some.length === countries.length;

  const mayDeliver = mayOpen("/settings/delivery");
  const mayTax = mayOpen("/settings/tax");
  const mayPay = mayOpen("/settings/ways");
  const canPay = online === "works" || cash;
  return (
    <Section title={text.needed}>
      <ul className="divide-border grid divide-y">
        <Need
          title={text.prices}
          level={priced === 0 ? "missing" : priced < published ? "some" : "good"}
          action={
            priced < published && market.id !== "default"
              ? { label: text.setPrices, onAction: () => setIsFilling(true) }
              : undefined
          }
        >
          {published === 0
            ? text.nothingPublished
            : priced === 0
              ? text.pricesMissing
              : priced < published
                ? text.pricesSome(priced, number(priced), number(published))
                : text.pricesAll(number(published))}{" "}
          <TextLink
            link={
              <Link
                to="/content/$collection"
                params={{ collection: productsCollection }}
                search={market.isOpen && priced < published ? unpricedProducts(market.id) : {}}
              />
            }
          >
            {text.openProducts}
          </TextLink>
        </Need>
        <Need
          title={text.delivery}
          level={
            noCountry(none)
              ? "missing"
              : none.length || part.length || collect.length
                ? "some"
                : "good"
          }
          action={
            market.isOpen && none.length > 0 && mayDeliver
              ? {
                  label: text.addDelivery,
                  link: <Link to="/settings/delivery/new" search={inMarket(market)} />,
                }
              : undefined
          }
          who={market.isOpen && none.length > 0 && !mayDeliver && text.askSettings}
        >
          {[
            none.length > 0 && text.deliveryMissing(named(none)),
            collect.length > 0 && text.deliveryCollect(named(collect)),
            part.length > 0 && text.deliveryPart(named(part)),
            !none.length && !collect.length && !part.length && text.deliveryThere,
          ]
            .filter(Boolean)
            .join(" ")}
        </Need>
        <Need
          title={text.tax}
          level={noCountry(untaxedCountries) ? "missing" : untaxed.length ? "some" : "good"}
          action={
            !untaxed.length || !mayTax
              ? undefined
              : firstUnrated
                ? {
                    label: text.setTax,
                    link: (
                      <Link to="/settings/tax/$place/rate" params={{ place: firstUnrated.place }} />
                    ),
                  }
                : { label: text.openTax, link: <Link to="/settings/tax" /> }
          }
          who={untaxed.length > 0 && !mayTax && text.askSettings}
        >
          {untaxed.length
            ? [
                unrated.length > 0 && text.taxMissing(list.format(unrated.map(({ name }) => name))),
                stuck.length > 0 && text.taxStuck(list.format(stuck.map(({ name }) => name))),
              ]
                .filter(Boolean)
                .join(" ")
            : countries.some(({ tax, provider }) => provider || tax?.length)
              ? text.taxThere
              : regions.length
                ? text.taxOnly(list.format(regions.map(({ name }) => name)))
                : text.taxNone}
        </Need>
        <Need
          title={text.payment}
          level={canPay ? (online === "works" ? "good" : "some") : "missing"}
          action={
            online !== "works" && mayPay
              ? { label: text.openWays, link: <Link to="/settings/ways" /> }
              : undefined
          }
          who={online !== "works" && !mayPay && text.askSettings}
        >
          {online === "works"
            ? text.paymentWorks(currency)
            : online === "no_keys"
              ? text.noKeys(currency)
              : text.noProvider(currency)}{" "}
          {cash && text.paymentCash}
        </Need>
      </ul>
      {isFilling && (
        <FillPrices market={market} usual={usual} onClose={() => setIsFilling(false)} />
      )}
    </Section>
  );
}
