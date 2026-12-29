import { type PlaceForm, regionsAt, tidyPostcode } from "@repo/addresses";
import { isAmong, readPostcodes } from "@repo/shop/postcodes";
import {
  Form,
  LinkList,
  Loaded,
  LongTextField,
  Mark,
  Notice,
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
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { useMarketName } from "../../shop/markets.ts";
import { reachOf } from "./coverage.ts";
import {
  byMarketQuery,
  type MarketDeliveries,
  onLatest,
  placeFormQuery,
  saveLatest,
  useOpened,
  type Zone,
  zonesQuery,
} from "./data.ts";
import { PlacesField } from "./places-field.tsx";
import { usePriceText } from "./use-price-text.ts";
import { words } from "./words.ts";

export function NewZone() {
  const markets = useQuery(byMarketQuery);
  const query = useQuery(zonesQuery);
  return (
    <Loaded from={query}>
      {(zones) => (
        <Loaded from={markets}>{(all) => <ZoneForm markets={all} zones={zones} />}</Loaded>
      )}
    </Loaded>
  );
}

export function ZonePage() {
  const { id } = getRouteApi("/studio/settings/delivery/zones/$id").useParams();
  const markets = useQuery(byMarketQuery);
  const query = useQuery(zonesQuery);
  const { opened: zone, isGone } = useOpened(
    id,
    query.data?.find((one) => one.id === id),
  );
  return (
    <Loaded from={query}>
      {() =>
        zone ? (
          <Loaded from={markets}>
            {(all) => (
              <ZoneForm markets={all} zones={query.data ?? []} zone={zone} isGone={isGone} />
            )}
          </Loaded>
        ) : (
          <NotFound />
        )
      }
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
  zones: readonly Zone[];
  zone?: Zone;
  /** A colleague deleted it while it was open here. */
  isGone?: boolean;
}

/** Some places under one name, for ways of delivery. Without `zone` it is a new one. */
function ZoneForm({ markets, zones, zone: opened, isGone = false }: ZoneFormProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const deliverTo = [...new Set(markets.flatMap(({ countries }) => countries))];
  const [id] = useState(() => opened?.id ?? crypto.randomUUID());
  // A new one is stored already if only the answer to its first save got lost.
  const zone = opened ?? zones.find((one) => one.id === id);
  const goBack = () => navigate({ to: "/settings/delivery", ignoreBlocker: true });

  const savedCountries =
    zone?.countries.filter((one) => deliverTo.includes(one)) ?? deliverTo.slice(0, 1);
  const form = useForm<Values>({
    saved: {
      name: zone?.name ?? "",
      countries: savedCountries,
      regions: savedCountries.length ? (zone?.regions ?? []) : [],
      postcodes: savedCountries.length ? (zone?.postcodes.join("\n") ?? "") : "",
    },
    required: ["name"],
    check: ({ countries }) => ({
      countries: countries.length ? undefined : texts.form.missing,
    }),
    save: ({ name, countries, regions, postcodes }) => {
      const isPart = countries.length === 1;
      return saveLatest(client, opened ? text.changedMeanwhile : text.savedBefore, () =>
        api.call("shop.save_zone", {
          id,
          revision: isGone ? 0 : (zone?.revision ?? 0),
          name,
          countries,
          regions: isPart ? regions : [],
          postcodes: isPart ? linesOf(postcodes) : [],
        }),
      );
    },
  });
  const { countries } = form.values;
  const country = countries.length === 1 ? (countries[0] ?? "") : "";
  const { data: place } = useQuery({ ...placeFormQuery(country), enabled: country !== "" });
  const using = markets.flatMap((market) =>
    market.deliveries.flatMap((delivery) => {
      const reach = zone && reachOf(delivery, zone, zones);
      return reach ? [{ market, delivery, reach }] : [];
    }),
  );

  return (
    <Page
      title={zone?.name ?? text.addZone}
      back={{ label: text.title, link: <Link to="/settings/delivery" /> }}
      saving={{
        done: text.zoneDone,
        isNew: !opened || isGone,
        onSaved: () => {
          goBack().catch(reportError);
        },
        ...(zone && { note: text.zoneNote }),
      }}
      {...((place?.postcode || using.length > 0) && {
        aside: (
          <>
            {place?.postcode && <CheckPostcode place={place} values={form.values} />}
            {using.length > 0 && <Using using={using} isOne={markets.length === 1} />}
          </>
        ),
      })}
      {...(zone &&
        !isGone && {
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
                  const { revision } = zone;
                  await onLatest(client, () => api.call("shop.delete_zone", { id, revision }));
                  toast.success(text.deleted(zone.name));
                  await goBack();
                  await refreshShopAndMoney(client);
                },
              },
            ],
          ],
        })}
    >
      <div className="grid max-w-2xl gap-4">
        {isGone && (
          <Notice tone="waiting" title={text.goneZoneTitle}>
            {text.goneZone}
          </Notice>
        )}
        <Form form={form}>
          <TextField label={text.name} hint={text.zoneNameHint} {...form.field("name")} />
          {(deliverTo.length > 1 || !savedCountries.length) && (
            <PlacesField
              label={text.countries}
              choices={deliverTo.map((one) => ({ value: one, label: countryName(one) }))}
              {...form.field("countries")}
              onChange={(chosen) => {
                form.change("countries", chosen);
                form.change("regions", []);
                form.change("postcodes", "");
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
  using: readonly {
    readonly market: MarketDeliveries;
    readonly delivery: MarketDeliveries["deliveries"][number];
    readonly reach: NonNullable<ReturnType<typeof reachOf>>;
  }[];
  isOne: boolean;
}

/** What buyers in the zone can choose, and what leaves them out. */
function Using({ using, isOne }: UsingProps) {
  const text = useWords(words);
  const [language] = useSite().languages;
  const marketName = useMarketName();
  const priceText = usePriceText();
  return (
    <Section title={text.usedBy} description={text.usedByWhy}>
      <LinkList
        label={text.usedBy}
        rows={using.map(({ market, delivery, reach }) => ({
          id: delivery.id,
          label: delivery.name[language] ?? "",
          detail: [text.reach[reach], !isOne && marketName(market)].filter(Boolean).join(". "),
          ...(reach !== "left_out" && {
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
