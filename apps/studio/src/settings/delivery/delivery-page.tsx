import {
  Disclosure,
  Empty,
  FieldRow,
  Fields,
  Form,
  Loaded,
  MoneyField,
  Notice,
  NumberField,
  RadioField,
  SelectField,
  TextField,
  toast,
  useForm,
  useFormat,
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
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { CarrierField } from "./carrier-field.tsx";
import {
  byMarketQuery,
  type Delivery,
  inMarket,
  type Market,
  useMarketName,
  usualMarket,
  useShipping,
  type Zone,
  zonesQuery,
} from "./data.ts";
import {
  type Beginning,
  isAlwaysFree,
  methodOf,
  paysCourier,
  type Values,
  valuesOf,
  withoutEmpty,
} from "./delivery-form.ts";
import { NotForField } from "./not-for-field.tsx";
import { PlacesField } from "./places-field.tsx";
import { canUse, useProblemOf } from "./problem.ts";
import { StepsField } from "./steps-field.tsx";
import { firstStep } from "./steps.ts";
import { words } from "./words.ts";

/** Prices are amounts, and nobody may write over one that their role doesn't show them. */
function NoAmounts() {
  const text = useWords(words);
  return (
    <Page title={text.title} back={{ label: text.title, link: <Link to="/settings/delivery" /> }}>
      <Empty title={text.noAmounts}>{text.noAmountsWhy}</Empty>
    </Page>
  );
}

export function NewDelivery() {
  const seesAmounts = useCan()("payments.read");
  const search = getRouteApi("/studio/settings/delivery/new").useSearch();
  const { market: chosen = usualMarket, to, location = null } = search;
  const markets = useQuery(byMarketQuery);
  const zonesFound = useQuery(zonesQuery);
  if (!seesAmounts) return <NoAmounts />;
  return (
    <Loaded from={markets}>
      {(all) => {
        const market = all.find(({ id }) => id === chosen);
        if (!market) return <NotFound />;
        const begin = { goesTo: to === undefined ? market.countries : [to], location };
        return (
          <Loaded from={zonesFound}>
            {(zones) => (
              <DeliveryForm market={market} isOnly={all.length === 1} zones={zones} begin={begin} />
            )}
          </Loaded>
        );
      }}
    </Loaded>
  );
}

export function DeliveryPage() {
  const seesAmounts = useCan()("payments.read");
  const { id } = getRouteApi("/studio/settings/delivery/$id").useParams();
  const markets = useQuery(byMarketQuery);
  const zonesFound = useQuery(zonesQuery);
  if (!seesAmounts) return <NoAmounts />;
  return (
    <Loaded from={markets}>
      {(all) => {
        const market = all.find(({ deliveries }) => deliveries.some((one) => one.id === id));
        const delivery = market?.deliveries.find((one) => one.id === id);
        if (!market || !delivery) return <NotFound />;
        return (
          <Loaded from={zonesFound}>
            {(zones) => (
              <DeliveryForm
                market={market}
                isOnly={all.length === 1}
                zones={zones}
                delivery={delivery}
                begin={{ goesTo: delivery.goesTo, location: null }}
              />
            )}
          </Loaded>
        );
      }}
    </Loaded>
  );
}

interface DeliveryFormProps {
  market: Market;
  /** With one market, nobody has to read its name. */
  isOnly: boolean;
  zones: readonly Zone[];
  begin: Beginning;
  delivery?: Delivery;
}

/** A way to get an order to the buyer, and what it costs. Without `delivery` it is a new one. */
function DeliveryForm({ market, isOnly, zones, begin, delivery }: DeliveryFormProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const { money } = useFormat();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const marketName = useMarketName();
  const shipping = useShipping();
  const problemOf = useProblemOf(shipping);
  const [language] = useSite().languages;
  const { currency, countries } = market;
  const [id] = useState(() => delivery?.id ?? crypto.randomUUID());
  const title = delivery?.name[language] ?? text.add;
  const problem = delivery && problemOf(delivery);

  const places = [
    ...countries.map((country) => ({ value: country, label: countryName(country) })),
    ...zones
      .filter((zone) => zone.countries.some((country) => countries.includes(country)))
      .map(({ id: value, name: label }) => ({ value, label })),
  ];
  // Somebody can stop selling to a country that a method still names.
  const isThere = (place: string) => places.some(({ value }) => value === place);
  const countriesOf = (place: string) =>
    zones.find(({ id: zone }) => zone === place)?.countries ?? [place];
  /** Whether a place can be left out of these: a zone of a country among them, or a country of a zone. */
  const isWithin = (goesTo: readonly string[]) => (place: string) =>
    !goesTo.includes(place) &&
    countriesOf(place).some((country) => goesTo.flatMap(countriesOf).includes(country));

  const { couriers } = shipping;
  const isSetUp = Boolean(couriers?.sender && couriers.boxes.length);
  const stored = valuesOf(delivery, begin);
  const form = useForm<Values>({
    saved: {
      ...stored,
      goesTo: stored.how === "collect" ? countries : stored.goesTo.filter(isThere),
      notTo: stored.notTo.filter(isThere),
    },
    required: ({ how, by, courier }) => {
      if (how === "send" && courier !== null && isSetUp) return ["service", "box", "gramsWithout"];
      return by === "weight" ? ["gramsWithout"] : [];
    },
    check: (values) => {
      const { how, name, goesTo, by, steps } = values;
      const isPriced = by !== "order" || !paysCourier(values);
      return {
        name: name[language]?.trim() ? undefined : texts.form.missing,
        courier: how === "send" && values.courier !== null && !isSetUp ? text.notSetUp : undefined,
        goesTo: how === "send" && !goesTo.length ? text.nowhere : undefined,
        ...Object.fromEntries(
          steps.flatMap(({ upTo, price }, index) => {
            const before = steps[index - 1]?.upTo ?? 0;
            const isLast = index === steps.length - 1;
            const limit = upTo === null ? !isLast && text.onlyLast : upTo <= before && text.goUp;
            return [
              ...(price === null && isPriced ? [[`steps.${index}.price`, texts.form.missing]] : []),
              ...(by !== "order" && limit ? [[`steps.${index}.upTo`, limit]] : []),
            ];
          }),
        ),
      };
    },
    save: (values) =>
      atFields(async () => {
        const notTo = values.notTo.filter(isWithin(values.goesTo));
        await api.call("shop.save_delivery", {
          id,
          ...inMarket(market),
          ...methodOf({ ...values, notTo }, currency),
        });
        await refreshShopAndMoney(client);
      }),
  });
  const { values, change } = form;
  const [showsTags, setShowsTags] = useState(false);
  const { by, steps, freeFrom } = values;
  const backToList = { to: "/settings/delivery", search: inMarket(market) } as const;
  const goBack = () => navigate({ ...backToList, ignoreBlocker: true });
  const collects = values.how === "collect";
  const exceptions = places.filter(({ value }) => isWithin(values.goesTo)(value));
  const locations = shipping.locations
    .filter((one) => canUse(one, collects) || one.id === values.location)
    .map(({ id: value, name: label }) => ({ value, label }));
  const asksCourier = paysCourier(values);
  const hasOwnPrice = !asksCourier || by !== "order";

  return (
    <Page
      title={title}
      back={{ label: text.title, link: <Link {...backToList} /> }}
      {...(!isOnly && { facts: text.inMarket(marketName(market), currency) })}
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
      <div className="grid max-w-2xl gap-4">
        {problem && (
          <Notice tone="bad" title={text.isOff}>
            {problem}
          </Notice>
        )}
        <Form form={form}>
          <RadioField
            label={text.how}
            choices={[
              { value: "send", label: text.weSend, hint: text.weSendWhy },
              { value: "collect", label: text.theyCollect, hint: text.theyCollectWhy },
            ]}
            value={values.how}
            onChange={(how) => {
              if (!how) return;
              change("how", how);
              change("location", null);
            }}
          />
          <TranslatedField
            label={text.name}
            hint={collects ? text.nameHintCollect : text.nameHint}
            isRequired
            field={form.field("name")}
          />
          {collects && (
            <SelectField
              label={text.collectAt}
              hint={locations.length ? text.collectAtHint : text.noSites}
              none={text.elsewhere}
              choices={locations}
              {...form.field("location")}
            />
          )}
          <TranslatedField
            label={collects ? (values.location ? text.moreToKnow : text.where) : text.howLong}
            hint={
              collects ? (values.location ? text.moreToKnowHint : text.whereHint) : text.howLongHint
            }
            field={form.field("help")}
          />
          {!collects && places.length > 1 && (
            <Fields title={text.places}>
              <PlacesField
                label={text.goes}
                hint={text.placesHint}
                choices={places}
                {...form.field("goesTo")}
              />
              {exceptions.length > 0 && (
                <PlacesField
                  label={text.except}
                  hint={text.exceptHint}
                  choices={exceptions}
                  {...form.field("notTo")}
                />
              )}
            </Fields>
          )}
          {!collects && couriers && couriers.couriers.length > 0 && (
            <Fields title={text.courier}>
              <CarrierField form={form} {...{ couriers, currency, countries, locations }} />
            </Fields>
          )}
          <Fields title={text.whosePrice}>
            {!collects && values.courier !== null && (
              <RadioField
                label={text.priceFrom}
                choices={[
                  { value: "tariff", label: text.yourPrice, hint: text.yourPriceWhy },
                  { value: "carrier", label: text.theirPrice, hint: text.theirPriceWhy },
                ]}
                value={values.charge}
                onChange={(charge) => charge && change("charge", charge)}
              />
            )}
            {hasOwnPrice && (
              <RadioField
                label={text.pricedBy}
                {...(asksCourier && { hint: text.onlyLimits })}
                choices={(["order", "weight", "value"] as const).map((value) => ({
                  value,
                  label: text.byKind[value],
                }))}
                value={by}
                onChange={(next) => {
                  if (!next) return;
                  change("by", next);
                  // A limit in grams is no amount.
                  change("steps", [firstStep(steps[0]?.price)]);
                }}
              />
            )}
            {by !== "order" && (
              <StepsField
                by={by}
                currency={currency}
                field={form.field("steps")}
                mistakeAt={(path) => form.mistakeAt(`steps.${path}`)}
              />
            )}
            {by === "weight" && (collects || values.courier === null) && (
              <NumberField
                label={text.gramsWithout}
                hint={text.gramsWithoutHint}
                min={1}
                unit="g"
                {...form.field("gramsWithout")}
              />
            )}
            <FieldRow>
              {by === "order" && hasOwnPrice && (
                <MoneyField
                  label={text.price}
                  hint={text.priceHint}
                  currency={currency}
                  value={steps[0]?.price ?? null}
                  onChange={(price) => change("steps", [firstStep(price)])}
                  error={form.mistakeAt("steps.0.price")}
                  isRequired
                />
              )}
              {!isAlwaysFree(values) && (
                <MoneyField
                  label={text.freeFromLabel}
                  hint={
                    freeFrom === null
                      ? text.neverFree
                      : text.freeFromHint(money(freeFrom, currency))
                  }
                  currency={currency}
                  {...form.field("freeFrom")}
                />
              )}
            </FieldRow>
          </Fields>
          {!collects && (
            <Disclosure
              title={text.notForTitle}
              summary={values.notFor || text.takesAll}
              isOpen={showsTags}
              onOpenChange={setShowsTags}
            >
              <NotForField field={form.field("notFor")} />
            </Disclosure>
          )}
        </Form>
      </div>
    </Page>
  );
}

interface TranslatedFieldProps {
  label: string;
  hint: string;
  isRequired?: boolean;
  field: FormField<Delivery["name"]>;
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
