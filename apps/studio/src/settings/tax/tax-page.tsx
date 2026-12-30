import {
  Empty,
  LinkList,
  Loaded,
  Mark,
  Notice,
  Page,
  Section,
  TextLink,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { ComponentProps } from "react";

import { Anchor } from "../../components/anchor.tsx";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useCountryName } from "../../shop/countries.ts";
import { useBackToSettings } from "../back.tsx";
import { CalculatorTroubles, TaxCalculators, useCalculatorIn } from "./calculators.tsx";
import {
  otherCurrencies,
  placeId,
  taxPlacesQuery,
  type TaxPlace,
  useCurrenciesIn,
} from "./data.ts";
import { useRateText } from "./rate-text.ts";
import { words } from "./words.ts";

const usualOf = ({ kinds }: TaxPlace) => kinds.find(({ kind }) => kind === null)?.now ?? null;

/** Where the shop collects tax. Mostly that is one place, and then its rates are the page. */
export function TaxSettings() {
  const text = useWords(words);
  const back = useBackToSettings();
  const { rate } = useRateText();
  const calculatorIn = useCalculatorIn();
  const query = useQuery(taxPlacesQuery);
  const { issuer, places = [] } = query.data ?? {};
  const [only, ...others] = places;
  if (only && !others.length)
    return (
      <PlacePage
        place={only}
        title={text.title}
        back={back}
        withoutTax={query.data?.withoutTax ?? []}
        isOnly
      />
    );
  const business = <Link to="/settings/invoices" />;
  return (
    <Page
      title={text.title}
      back={back}
      {...(places.length > 0 && {
        facts: text.prices,
        actions: [{ label: text.changePlaces, link: business }],
      })}
    >
      <Loaded from={query}>
        {({ withoutTax }) => (
          <div className="grid max-w-3xl gap-4">
            <CalculatorTroubles />
            <WithoutTax countries={withoutTax} />
            {places.length ? (
              <LinkList
                label={text.title}
                rows={places.map((place) => {
                  const usual = usualOf(place);
                  const calculator = calculatorIn(place.country);
                  return {
                    id: placeId(place),
                    label: place.name,
                    detail: place.kinds
                      .flatMap(({ kind, title, now }) =>
                        kind !== null && now ? [`${title}: ${rate(now)}`] : [],
                      )
                      .join(". "),
                    end:
                      calculator ??
                      (usual ? rate(usual) : <Mark tone="bad">{text.nobodySaid}</Mark>),
                    link:
                      usual || calculator ? (
                        <Link to="/settings/tax/$place" params={{ place: placeId(place) }} />
                      ) : (
                        <Link to="/settings/tax/$place/rate" params={{ place: placeId(place) }} />
                      ),
                  };
                })}
              />
            ) : (
              <Empty
                title={text.none}
                action={{
                  label: issuer === null ? text.writeBusiness : text.choosePlaces,
                  link: business,
                }}
              >
                {text.noneWhy}
              </Empty>
            )}
            <TaxCalculators />
          </div>
        )}
      </Loaded>
    </Page>
  );
}

/** Not a mistake: a shop only charges tax where its business is registered. */
function WithoutTax({ countries }: { countries: readonly string[] }) {
  const text = useWords(words);
  const { language } = useUi();
  const countryName = useCountryName();
  if (!countries.length) return null;
  const names = new Intl.ListFormat(language).format(countries.map(countryName));
  return <Notice>{text.withoutTax(names)}</Notice>;
}

export function useBackToTax() {
  const { title } = useWords(words);
  return { label: title, link: <Link to="/settings/tax" /> };
}

export function OnePlace() {
  const { place: id } = getRouteApi("/studio/settings/tax/$place").useParams();
  const back = useBackToTax();
  const query = useQuery(taxPlacesQuery);
  return (
    <Loaded from={query}>
      {({ places }) => {
        const place = places.find((one) => placeId(one) === id);
        return place ? <PlacePage place={place} title={place.name} back={back} /> : <NotFound />;
      }}
    </Loaded>
  );
}

interface PlacePageProps {
  place: TaxPlace;
  title: string;
  back: ComponentProps<typeof Page>["back"];
  /** Where buyers pay no tax, if no other page says it. */
  withoutTax?: readonly string[];
  /** The shop collects tax nowhere else, so this page also has what the list of places would show. */
  isOnly?: boolean;
}

/** The rates of one place, by the kind of goods. */
function PlacePage({ place, title, back, withoutTax = [], isOnly = false }: PlacePageProps) {
  const text = useWords(words);
  const { day } = useFormat();
  const { rate, standing } = useRateText();
  const params = { place: placeId(place) };
  const seesAmounts = useCan()("payments.read");
  const currencies = useCurrenciesIn(place);
  const countryName = useCountryName();
  const calculator = useCalculatorIn()(place.country);
  const countOf = ({ kind, products }: TaxPlace["kinds"][number]) => {
    if (kind === null || kind === "delivery") return "";
    return products ? text.onProducts(products) : text.onNone;
  };
  return (
    <Page
      title={title}
      {...(back && { back })}
      facts={text.prices}
      actions={[
        { label: text.changePlaces, link: <Link to="/settings/invoices" /> },
        {
          label: text.addKind,
          icon: <Plus aria-hidden />,
          link: <Link to="/settings/tax/$place/new" params={params} />,
        },
      ]}
    >
      <div className="grid max-w-3xl gap-4">
        {isOnly && <CalculatorTroubles />}
        {calculator !== undefined && (
          <Notice>{text.byCalculator(calculator, countryName(place.country))}</Notice>
        )}
        {!usualOf(place) && calculator === undefined && (
          <Notice
            tone="bad"
            title={text.nobodySaid}
            actions={[
              {
                label: text.writeRate,
                link: <Link to="/settings/tax/$place/rate" params={params} />,
              },
            ]}
          >
            {text.nothingSold}
          </Notice>
        )}
        {place.kinds.flatMap((one) =>
          (seesAmounts && calculator === undefined ? otherCurrencies(one, currencies) : []).map(
            (currency) => (
              <Notice key={`${one.kind} ${currency}`} tone="bad">
                {text.limitElsewhere(one.title, currency)}
              </Notice>
            ),
          ),
        )}
        <WithoutTax countries={withoutTax} />
        {place.country === "CA" && !place.region && <Notice>{text.onlyFederal}</Notice>}
        <Section title={title === place.name ? text.kinds : place.name} description={text.kindsWhy}>
          <LinkList
            label={text.kinds}
            rows={place.kinds.map((one) => ({
              id: one.kind ?? "",
              label: one.title,
              detail: [standing(one), countOf(one)].filter(Boolean).join(". "),
              end: one.now ? (
                rate(one.now)
              ) : one.kind !== null ? (
                text.likeMost
              ) : calculator === undefined ? (
                <Mark tone="bad">{text.nobodySaid}</Mark>
              ) : (
                text.nobodySaid
              ),
              link: (
                <Link
                  to="/settings/tax/$place/rate"
                  params={params}
                  search={one.kind === null ? {} : { kind: one.kind }}
                />
              ),
            }))}
          />
        </Section>
        {isOnly && <TaxCalculators />}
        {place.sources.length > 0 && (
          <Section title={text.sources} description={text.sourcesWhy}>
            <ul className="grid gap-2">
              {place.sources.map(({ title: name, url, checkedOn }) => (
                <li key={url}>
                  <TextLink link={<Anchor href={url} target="_blank" />}>{name}</TextLink>
                  <span className="text-muted-foreground block">
                    {text.checkedOn(day(checkedOn))}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </Page>
  );
}
