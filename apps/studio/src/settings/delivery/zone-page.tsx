import { type PlaceForm, regionsAt, tidyPostcode } from "@repo/addresses";
import { isAmong, readPostcodes } from "@repo/shop/postcodes";
import {
  Form,
  LinkList,
  Loaded,
  LongTextField,
  Mark,
  Section,
  TextField,
  toast,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { atFields } from "../../saving/refused.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import {
  byMarketQuery,
  type MarketDeliveries,
  placeFormQuery,
  useMarketName,
  type Zone,
  zonesQuery,
} from "./data.ts";
import { PlacesField } from "./places-field.tsx";
import { usePriceText } from "./use-price-text.ts";
import { words } from "./words.ts";

export function NewZone() {
  const markets = useQuery(byMarketQuery);
  return <Loaded from={markets}>{(all) => <ZoneForm markets={all} />}</Loaded>;
}

export function ZonePage() {
  const { id } = getRouteApi("/studio/settings/delivery/zones/$id").useParams();
  const markets = useQuery(byMarketQuery);
  const query = useQuery(zonesQuery);
  return (
    <Loaded from={query}>
      {(zones) => {
        const zone = zones.find((one) => one.id === id);
        if (!zone) return <NotFound />;
        return <Loaded from={markets}>{(all) => <ZoneForm markets={all} zone={zone} />}</Loaded>;
      }}
    </Loaded>
  );
}

/** What several postcodes in a row look like in this country, such as "EC1 - EC4" or "110001 - 110034". */
function rangeLike(example: string) {
  const [, letters, number] = /^(\p{L}+)(\d+)/u.exec(example) ?? [];
  if (letters !== undefined) return `${letters}${number} - ${letters}${Number(number) + 3}`;
  const last = /\d$/u.test(example) ? example : (example.split(" ")[0] ?? example);
  return `${last.slice(0, -2)}01 - ${last}`;
}

interface Values {
  name: string;
  countries: readonly string[];
  regions: readonly string[];
  /** As somebody types them, one on each line. */
  postcodes: string;
}

const linesOf = (typed: string) => typed.split(/[\n,;]/u).filter((line) => line.trim() !== "");

interface ZoneFormProps {
  markets: readonly MarketDeliveries[];
  zone?: Zone;
}

/** Some places under one name, for ways of delivery. Without `zone` it is a new one. */
function ZoneForm({ markets, zone }: ZoneFormProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const deliverTo = [...new Set(markets.flatMap(({ countries }) => countries))];
  const [id] = useState(() => zone?.id ?? crypto.randomUUID());
  const goBack = () => navigate({ to: "/settings/delivery", ignoreBlocker: true });

  const form = useForm<Values>({
    saved: {
      name: zone?.name ?? "",
      countries: zone?.countries.filter((one) => deliverTo.includes(one)) ?? deliverTo.slice(0, 1),
      regions: zone?.regions ?? [],
      postcodes: zone?.postcodes.join("\n") ?? "",
    },
    required: ["name"],
    check: ({ countries }) => ({
      countries: countries.length ? undefined : texts.form.missing,
    }),
    save: ({ name, countries, regions, postcodes }) =>
      atFields(async () => {
        const isPart = countries.length === 1;
        await api.call("shop.save_zone", {
          id,
          name,
          countries,
          regions: isPart ? regions : [],
          postcodes: isPart ? linesOf(postcodes) : [],
        });
        await refreshShopAndMoney(client);
      }),
  });
  const { countries } = form.values;
  const country = countries.length === 1 ? (countries[0] ?? "") : "";
  const { data: place } = useQuery({ ...placeFormQuery(country), enabled: country !== "" });
  const using = markets.flatMap((market) =>
    market.deliveries
      .filter(({ goesTo, notTo }) => goesTo.includes(id) || notTo.includes(id))
      .map((delivery) => ({ market, delivery })),
  );

  return (
    <Page
      title={zone?.name ?? text.addZone}
      back={{ label: text.title, link: <Link to="/settings/delivery" /> }}
      saving={{
        done: text.zoneDone,
        isNew: !zone,
        onSaved: () => {
          goBack().catch(reportError);
        },
        ...(zone && { note: text.zoneNote }),
      }}
      {...((place?.postcode || using.length > 0) && {
        aside: (
          <>
            {place?.postcode && <CheckPostcode place={place} values={form.values} />}
            {using.length > 0 && <Using id={id} using={using} isOne={markets.length === 1} />}
          </>
        ),
      })}
      {...(zone && {
        more: [
          [
            {
              label: text.delete,
              icon: <Trash2 aria-hidden />,
              asks: {
                kind: "delete",
                question: text.deleteTitle(zone.name),
                consequence: text.deleteZoneWhy,
                confirm: text.delete,
              },
              onAction: async () => {
                await api.call("shop.delete_zone", { id });
                toast.success(text.deleted(zone.name));
                await goBack();
                await refreshShopAndMoney(client);
              },
            },
          ],
        ],
      })}
    >
      <div className="max-w-2xl">
        <Form form={form}>
          <TextField label={text.name} hint={text.zoneNameHint} {...form.field("name")} />
          {deliverTo.length > 1 && (
            <PlacesField
              label={text.countries}
              choices={deliverTo.map((one) => ({ value: one, label: countryName(one) }))}
              {...form.field("countries")}
              // The states and postcodes of one country mean something else in another.
              onChange={(chosen) => {
                form.change("countries", chosen);
                form.change("regions", []);
              }}
            />
          )}
          {place && place.regions.length > 0 && (
            <PlacesField
              label={place.labels.region}
              hint={text.regionsHint}
              choices={place.regions.map(({ code, name }) => ({ value: code, label: name }))}
              {...form.field("regions")}
            />
          )}
          {place?.postcode && (
            <LongTextField
              label={place.labels.postcode}
              hint={text.postcodesHint(rangeLike(place.postcode.example))}
              rows={4}
              {...form.field("postcodes")}
            />
          )}
          {country && <p className="text-muted-foreground">{text.allOfIt(countryName(country))}</p>}
        </Form>
      </div>
    </Page>
  );
}

/** Whether a postcode is in what the form says now, before anybody saves it. */
function CheckPostcode({ place, values }: { place: PlaceForm; values: Values }) {
  const text = useWords(words);
  const [typed, setTyped] = useState("");
  const { postcode, regions } = place;
  const written = typed.trim() ? tidyPostcode(place, typed) : null;
  const parts = linesOf(values.postcodes).flatMap((line) => readPostcodes(place, line) ?? []);
  const answer = () => {
    if (!typed.trim() || !postcode) return null;
    if (written === null) return text.looksLike(postcode.example);
    const match = parts.find((part) => isAmong(written, part));
    if (match !== undefined) return <Mark tone="good">{text.isIn(match)}</Mark>;
    const [region] = regionsAt({ regions }, written);
    if (region && values.regions.includes(region.code))
      return <Mark tone="good">{text.isIn(region.name)}</Mark>;
    if (!parts.length && !values.regions.length) return <Mark tone="good">{text.isInCountry}</Mark>;
    return <Mark>{text.isOut}</Mark>;
  };
  return (
    <Section title={text.checkTitle}>
      <TextField label={text.buyersPostcode} value={typed} onChange={setTyped} />
      <p aria-live="polite">{answer()}</p>
    </Section>
  );
}

interface UsingProps {
  id: string;
  using: readonly {
    readonly market: MarketDeliveries;
    readonly delivery: MarketDeliveries["deliveries"][number];
  }[];
  isOne: boolean;
}

/** The methods that a change of the zone changes too. */
function Using({ id, using, isOne }: UsingProps) {
  const text = useWords(words);
  const [language] = useSite().languages;
  const marketName = useMarketName();
  const priceText = usePriceText();
  return (
    <Section title={text.usedBy}>
      <LinkList
        label={text.usedBy}
        rows={using.map(({ market, delivery }) => ({
          id: delivery.id,
          label: delivery.name[language] ?? "",
          detail: [
            delivery.goesTo.includes(id) ? text.goesHere : text.leavesOut,
            !isOne && marketName(market),
          ]
            .filter(Boolean)
            .join(". "),
          ...(delivery.goesTo.includes(id) && {
            end:
              delivery.carrier?.charge === "carrier"
                ? text.courierPrice
                : priceText(delivery.price),
          }),
          link: <Link to="/settings/delivery/$id" params={{ id: delivery.id }} />,
        }))}
      />
    </Section>
  );
}
