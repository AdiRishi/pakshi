import { wireMoney } from "@repo/definition/wire";
import {
  FieldRow,
  Form,
  Loaded,
  MoneyField,
  NumberField,
  RadioField,
  TextField,
  toast,
  useForm,
  useUi,
  type FormField,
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
import { useSite, useSiteLanguageName, type Site } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { deliveriesQuery, type Delivery, type Zone, zonesQuery } from "./data.ts";
import { NotForField } from "./not-for-field.tsx";
import { PlacesField } from "./places-field.tsx";
import { StepsField } from "./steps-field.tsx";
import { firstStep, type PricedBy, priceOf, type Step, stepsOf } from "./steps.ts";
import { words } from "./words.ts";

type Shop = NonNullable<Site["shop"]>;

export function NewDelivery() {
  const { shop } = useSite();
  const query = useQuery(zonesQuery);
  return (
    <Loaded from={query}>{(zones) => shop && <DeliveryForm shop={shop} zones={zones} />}</Loaded>
  );
}

export function DeliveryPage() {
  const { id } = getRouteApi("/studio/settings/delivery/$id").useParams();
  const { shop } = useSite();
  const query = useQuery(deliveriesQuery);
  const zonesFound = useQuery(zonesQuery);
  return (
    <Loaded from={query}>
      {(deliveries) => {
        const delivery = deliveries.find((one) => one.id === id);
        if (!shop || !delivery) return <NotFound />;
        return (
          <Loaded from={zonesFound}>
            {(zones) => <DeliveryForm shop={shop} zones={zones} delivery={delivery} />}
          </Loaded>
        );
      }}
    </Loaded>
  );
}

type Translated = Delivery["name"];
const withoutEmpty = (texts: Translated): Translated =>
  Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim() !== ""));

interface Values {
  how: "send" | "collect";
  name: Translated;
  help: Translated;
  goesTo: readonly string[];
  notTo: readonly string[];
  by: PricedBy;
  steps: readonly Step[];
  gramsWithout: number | null;
  /** As somebody types them, with commas between them. */
  notFor: string;
  freeFrom: number | null;
}

/** What costs nothing can't become free. */
const isAlwaysFree = ({ by, steps }: Pick<Values, "by" | "steps">) =>
  by === "order" && steps[0]?.price === 0;

interface DeliveryFormProps {
  shop: Shop;
  zones: readonly Zone[];
  delivery?: Delivery;
}

/** A way to get an order to the buyer, and what it costs. Without `delivery` it is a new one. */
function DeliveryForm({ shop, zones, delivery }: DeliveryFormProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const [language] = useSite().languages;
  const { currency, deliverTo } = shop;
  const [id] = useState(() => delivery?.id ?? crypto.randomUUID());
  const title = delivery?.name[language] ?? text.add;

  const places = [
    ...deliverTo.map((country) => ({ value: country, label: countryName(country) })),
    ...zones.map(({ id: value, name: label }) => ({ value, label })),
  ];
  // The site's code can stop delivering to a country that staff chose before.
  const isThere = (place: string) => places.some(({ value }) => value === place);

  const countriesOf = (place: string) =>
    zones.find(({ id: zone }) => zone === place)?.countries ?? [place];
  /** Whether a place can be left out of these: a zone of a country among them, or a country of a zone. */
  const isWithin = (goesTo: readonly string[]) => (place: string) =>
    !goesTo.includes(place) &&
    countriesOf(place).some((country) => goesTo.flatMap(countriesOf).includes(country));

  const form = useForm<Values>({
    saved: {
      how: delivery?.collects ? "collect" : "send",
      name: delivery?.name ?? {},
      help: delivery?.help ?? {},
      goesTo: delivery && !delivery.collects ? delivery.goesTo.filter(isThere) : deliverTo,
      notTo: delivery?.notTo.filter(isThere) ?? [],
      by: delivery?.price.by ?? "order",
      steps: delivery ? stepsOf(delivery.price) : [firstStep()],
      gramsWithout: delivery?.price.by === "weight" ? delivery.price.gramsWithout : null,
      freeFrom: delivery?.freeFrom?.$money[0] ?? null,
      notFor: delivery?.notFor.join(", ") ?? "",
    },
    required: ({ by }) => (by === "weight" ? ["gramsWithout"] : []),
    check: ({ how, name, goesTo, by, steps }) => ({
      name: name[language]?.trim() ? undefined : texts.form.missing,
      goesTo: how === "send" && !goesTo.length ? text.nowhere : undefined,
      ...Object.fromEntries(
        steps.flatMap(({ upTo, price }, index) => {
          const before = steps[index - 1]?.upTo ?? 0;
          const isLast = index === steps.length - 1;
          const limit = upTo === null ? !isLast && text.onlyLast : upTo <= before && text.goUp;
          return [
            ...(price === null ? [[`steps.${index}.price`, texts.form.missing]] : []),
            ...(by !== "order" && limit ? [[`steps.${index}.upTo`, limit]] : []),
          ];
        }),
      ),
    }),
    save: async ({ how, name, help, goesTo, notTo, by, steps, gramsWithout, freeFrom, notFor }) => {
      await api.call("shop.save_delivery", {
        id,
        name: withoutEmpty(name),
        help: withoutEmpty(help),
        goesTo: how === "collect" ? [] : goesTo,
        notTo: how === "collect" ? [] : notTo.filter(isWithin(goesTo)),
        collects: how === "collect",
        location: delivery?.location ?? null,
        carrier: how === "collect" ? null : (delivery?.carrier ?? null),
        price: priceOf(by, steps, gramsWithout ?? 0, currency),
        freeFrom:
          isAlwaysFree({ by, steps }) || freeFrom === null ? null : wireMoney(freeFrom, currency),
        notFor: how === "collect" ? [] : notFor.split(","),
      });
      await refreshShopAndMoney(client);
    },
  });
  const goBack = () => navigate({ to: "/settings/delivery", ignoreBlocker: true });
  const { by, steps } = form.values;
  const collects = form.values.how === "collect";
  const exceptions = places.filter(({ value }) => isWithin(form.values.goesTo)(value));

  return (
    <Page
      title={title}
      back={{ label: text.title, link: <Link to="/settings/delivery" /> }}
      saving={{
        done: text.done,
        isNew: !delivery,
        onSaved: () => {
          goBack().catch(reportError);
        },
        ...(delivery && { note: text.keepsPrice }),
      }}
      {...(delivery && {
        more: [
          [
            {
              label: text.delete,
              icon: <Trash2 aria-hidden />,
              asks: {
                kind: "delete",
                question: text.deleteTitle(title),
                consequence: text.deleteWhy,
                confirm: text.delete,
              },
              onAction: async () => {
                await api.call("shop.delete_delivery", { id });
                toast.success(text.deleted(title));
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
          <RadioField
            label={text.how}
            choices={[
              { value: "send", label: text.weSend },
              { value: "collect", label: text.theyCollect },
            ]}
            value={form.values.how}
            onChange={(how) => how && form.change("how", how)}
          />
          <TranslatedField
            label={text.name}
            hint={collects ? text.nameHintCollect : text.nameHint}
            isRequired
            field={form.field("name")}
          />
          <TranslatedField
            label={collects ? text.where : text.howLong}
            hint={collects ? text.whereHint : text.howLongHint}
            field={form.field("help")}
          />
          {!collects && places.length > 1 && (
            <PlacesField
              label={text.places}
              hint={text.placesHint}
              choices={places}
              {...form.field("goesTo")}
            />
          )}
          {!collects && exceptions.length > 0 && (
            <PlacesField
              label={text.except}
              hint={text.exceptHint}
              choices={exceptions}
              {...form.field("notTo")}
            />
          )}
          {!collects && <NotForField field={form.field("notFor")} />}
          <RadioField
            label={text.pricedBy}
            choices={(["order", "weight", "value"] as const).map((value) => ({
              value,
              label: text.byKind[value],
            }))}
            value={by}
            onChange={(next) => {
              if (!next) return;
              form.change("by", next);
              // A limit in grams is no amount.
              form.change("steps", [firstStep(steps[0]?.price)]);
            }}
          />
          {by !== "order" && (
            <StepsField
              by={by}
              currency={currency}
              field={form.field("steps")}
              mistakeAt={(path) => form.mistakeAt(`steps.${path}`)}
            />
          )}
          {by === "weight" && (
            <NumberField
              label={text.gramsWithout}
              hint={text.gramsWithoutHint}
              min={1}
              unit="g"
              {...form.field("gramsWithout")}
            />
          )}
          <FieldRow>
            {by === "order" && (
              <MoneyField
                label={text.price}
                hint={text.priceHint}
                currency={currency}
                value={steps[0]?.price ?? null}
                onChange={(price) => form.change("steps", [firstStep(price)])}
                error={form.mistakeAt("steps.0.price")}
                isRequired
              />
            )}
            {!isAlwaysFree(form.values) && (
              <MoneyField
                label={text.freeFromLabel}
                hint={text.freeFromHint}
                currency={currency}
                {...form.field("freeFrom")}
              />
            )}
          </FieldRow>
        </Form>
      </div>
    </Page>
  );
}

interface TranslatedFieldProps {
  label: string;
  hint: string;
  isRequired?: boolean;
  field: FormField<Translated>;
}

/** One text for each language of the site. The others fall back to the first. */
function TranslatedField({ label, hint, isRequired = false, field }: TranslatedFieldProps) {
  const { inLanguage } = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const [first] = languages;
  return languages.map((language) => (
    <TextField
      key={language}
      label={languages.length > 1 ? inLanguage(label, languageName(language)) : label}
      value={field.value[language] ?? ""}
      onChange={(text) => field.onChange(withoutEmpty({ ...field.value, [language]: text }))}
      {...(language === first && {
        hint,
        isRequired,
        error: field.error,
        onTakeTheirs: field.onTakeTheirs,
      })}
    />
  ));
}
