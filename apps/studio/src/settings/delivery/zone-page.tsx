import { Form, Loaded, LongTextField, TextField, toast, useForm, useUi } from "@repo/ui";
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
import { placeFormQuery, type Zone, zonesQuery } from "./data.ts";
import { PlacesField } from "./places-field.tsx";
import { words } from "./words.ts";

export function NewZone() {
  const { shop } = useSite();
  return shop && <ZoneForm deliverTo={shop.deliverTo} />;
}

export function ZonePage() {
  const { id } = getRouteApi("/studio/settings/delivery/zones/$id").useParams();
  const { shop } = useSite();
  const query = useQuery(zonesQuery);
  return (
    <Loaded from={query}>
      {(zones) => {
        const zone = zones.find((one) => one.id === id);
        return shop && zone ? <ZoneForm deliverTo={shop.deliverTo} zone={zone} /> : <NotFound />;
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

/** Some places under one name, for ways of delivery. Without `zone` it is a new one. */
function ZoneForm({ deliverTo, zone }: { deliverTo: readonly string[]; zone?: Zone }) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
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
        const typed = postcodes.split(/[\n,;]/u).filter((line) => line.trim() !== "");
        await api.call("shop.save_zone", {
          id,
          name,
          countries,
          regions: isPart ? regions : [],
          postcodes: isPart ? typed : [],
        });
        await refreshShopAndMoney(client);
      }),
  });
  const { countries } = form.values;
  const country = countries.length === 1 ? (countries[0] ?? "") : "";
  const { data: place } = useQuery({ ...placeFormQuery(country), enabled: country !== "" });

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
      <div className="max-w-lg">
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
