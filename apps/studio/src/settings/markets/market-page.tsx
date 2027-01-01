import {
  CountriesField,
  Form,
  LinkList,
  Loaded,
  Mark,
  Notice,
  Section,
  SelectField,
  TextField,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Store } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { providersQuery } from "../../money/data.ts";
import { atFields } from "../../saving/refused.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useCountryName } from "../../shop/countries.ts";
import { useMarketName } from "../../shop/markets.ts";
import { listsQuery, marketsQuery, saving, type Market } from "../../shop/pricing/data.ts";
import { MarketMark } from "./list-page.tsx";
import { Needs } from "./needs.tsx";
import { words } from "./words.ts";

export function NewMarket() {
  return <Loaded from={useQuery(marketsQuery)}>{(all) => <MarketForm all={all} />}</Loaded>;
}

export function MarketPage() {
  const { id } = getRouteApi("/studio/settings/markets/$id").useParams();
  return (
    <Loaded from={useQuery(marketsQuery)}>
      {(all) => {
        const market = all.find((one) => one.id === id);
        return market ? <MarketForm key={id} all={all} market={market} /> : <NotFound />;
      }}
    </Loaded>
  );
}

interface MarketFormProps {
  all: readonly Market[];
  market?: Market;
}

interface Values {
  readonly name: string;
  readonly countries: readonly string[];
  readonly currency: string | null;
}

/** Where a shop sells in one currency. Without `market` it is a new one. */
function MarketForm({ all, market }: MarketFormProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const marketName = useMarketName();
  const [id] = useState(() => market?.id ?? crypto.randomUUID());
  const usual = all.find((one) => one.id === "default");
  const isUsual = market !== undefined && market === usual;
  const providers = useQuery({ ...providersQuery, enabled: !market });
  const currencies = new Set([
    ...all.map(({ currency }) => currency),
    ...(providers.data ?? []).flatMap((provider) => provider.currencies),
  ]);

  const form = useForm<Values>({
    saved: {
      name: market?.name ?? "",
      countries: market?.countries.map(({ country }) => country) ?? [],
      currency: market?.currency ?? (currencies.size === 1 ? (usual?.currency ?? null) : null),
    },
    required: ["name", "currency"],
    check: ({ countries }) => ({ countries: countries.length ? undefined : texts.form.missing }),
    save: ({ name, countries, currency }) =>
      atFields(() =>
        saving(client, () =>
          api.call("pricing.save_market", {
            id,
            name: name.trim(),
            countries,
            currency: currency ?? "",
            revision: market?.revision ?? 0,
          }),
        ),
      ),
  });
  const { values } = form;
  const also = all.flatMap((other) =>
    other.id === id || !other.isOpen
      ? []
      : other.countries.flatMap(({ country }) =>
          values.countries.includes(country)
            ? [text.alsoIn(countryName(country), marketName(other))]
            : [],
        ),
  );
  const title = market ? marketName(market) : text.add;
  const change = (isOpen: boolean) => async () => {
    if (!market) return;
    const { revision } = market;
    await saving(client, () => api.call("pricing.open_market", { id, revision, isOpen }));
    toast.success(isOpen ? text.opened(title) : text.closed(title));
  };

  return (
    <Page
      title={title}
      back={{ label: text.title, link: <Link to="/settings/markets" /> }}
      {...(market && {
        state: <MarketMark market={market} />,
        facts: market.currency,
        aside: <Beside market={market} />,
        ...(!isUsual && {
          more: [
            [
              market.isOpen
                ? {
                    label: text.close,
                    icon: <Store aria-hidden />,
                    asks: {
                      kind: "stop",
                      question: text.closeTitle(title),
                      consequence: text.closeWhy,
                      confirm: text.closeDo,
                    },
                    onAction: change(false),
                  }
                : { label: text.open, icon: <Store aria-hidden />, onAction: change(true) },
            ],
          ],
        }),
      })}
      saving={{
        isNew: !market,
        submit: market ? undefined : text.save,
        done: market ? text.saved : text.created,
        onSaved: () => {
          if (!market)
            navigate({
              to: "/settings/markets/$id",
              params: { id },
              replace: true,
              ignoreBlocker: true,
            }).catch(reportError);
        },
      }}
    >
      {market && !market.isOpen && (
        <Notice title={text.isClosed} actions={[{ label: text.open, onAction: change(true) }]}>
          {text.isClosedWhy}
        </Notice>
      )}
      {market && <Needs market={market} usual={usual?.currency ?? market.currency} />}
      {isUsual ? (
        <ByCountry market={market} note={text.usualFixed} />
      ) : (
        <>
          {market &&
            (market.countries.length > 1 ||
              market.countries.some(({ regions }) => regions.length)) && (
              <ByCountry market={market} />
            )}
          <Form form={form}>
            <CountriesField
              label={text.countries}
              hint={text.countriesHint}
              {...form.field("countries")}
              isRequired
              onChange={(countries) => {
                form.change("countries", countries);
                // Most markets are one country, and are called like it.
                const [before = ""] = values.countries;
                const [first = ""] = countries;
                if (!market && (!values.name || values.name === countryName(before)))
                  form.change("name", first && countryName(first));
              }}
            />
            {also.length > 0 && (
              <p className="text-muted-foreground -mt-2">
                {also.join(" ")} {text.alsoInWhy}
              </p>
            )}
            <TextField label={text.name} hint={text.nameHint} {...form.field("name")} />
            <SelectField
              label={text.currency}
              hint={market ? text.currencyFixed : text.currencyHint}
              isDisabled={market !== undefined}
              choices={[...currencies].map((value) => ({ value, label: value }))}
              {...form.field("currency")}
            />
          </Form>
        </>
      )}
    </Page>
  );
}

/** Whether an order can go to each country of a market. */
function ByCountry({ market, note }: { market: Market; note?: string }) {
  const text = useWords(words);
  const { number } = useFormat();
  const countryName = useCountryName();
  const tones = { all: "good", part: "waiting", collect: "waiting", none: "bad" } as const;
  type Taxed = Pick<Market["countries"][number], "tax" | "provider">;
  const taxOf = ({ tax, provider }: Taxed) => {
    if (provider)
      return tax ? provider.title : <Mark tone="bad">{text.calculatorStuck(provider.title)}</Mark>;
    if (tax === null) return <Mark tone="bad">{text.noRate}</Mark>;
    if (!tax.length) return text.noTax;
    return tax.map(({ name, percent }) => text.rate(name, number(percent))).join(" + ");
  };
  return (
    <Section title={text.byCountry} description={note}>
      <ul className="divide-border grid divide-y">
        {market.countries.map((one) => {
          const { country, delivery, tax, regions } = one;
          return (
            <li
              key={country}
              className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_10rem_10rem]"
            >
              <span className="font-medium">{countryName(country)}</span>
              <span>
                <span className="sr-only">{text.delivery}: </span>
                <Mark tone={tones[delivery]}>{text.reach[delivery]}</Mark>
              </span>
              <span>
                <span className="sr-only">{text.tax}: </span>
                {(!regions.length || one.provider || tax === null || tax.length > 0) && (
                  <span className="block">{taxOf(one)}</span>
                )}
                {regions.map((region) => (
                  <span key={region.place} className="block">
                    {taxOf(region)}
                    <span className="text-muted-foreground block">{region.name}</span>
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Beside({ market }: { market: Market }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { data: lists } = useQuery(listsQuery);
  const here = lists?.filter((list) => list.market === market.id);
  return (
    <>
      <Section title={text.offers}>
        <LinkList
          label={text.offers}
          rows={[
            {
              id: "lists",
              label: text.openLists,
              end: here && number(here.length),
              link: <Link to="/shop/price-lists" />,
            },
            {
              id: "promotions",
              label: text.openPromotions,
              link: <Link to="/shop/promotions" />,
            },
          ]}
        />
      </Section>
      <Section title={text.howTheyChoose}>
        <p className="text-pretty">
          {market.id === "default" ? text.howUsual : text.howTheyChooseWhy}
        </p>
      </Section>
    </>
  );
}
