import { wireMoney } from "@repo/definition/wire";
import {
  ChecksField,
  FieldRow,
  Form,
  Loaded,
  MoneyField,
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
import { deliveriesQuery, type Delivery } from "./data.ts";
import { words } from "./words.ts";

type Shop = NonNullable<Site["shop"]>;

export function NewDelivery() {
  const { shop } = useSite();
  return shop && <DeliveryForm shop={shop} />;
}

export function DeliveryPage() {
  const { id } = getRouteApi("/studio/settings/delivery/$id").useParams();
  const { shop } = useSite();
  const query = useQuery(deliveriesQuery);
  return (
    <Loaded from={query}>
      {(deliveries) => {
        const delivery = deliveries.find((one) => one.id === id);
        return shop && delivery ? <DeliveryForm shop={shop} delivery={delivery} /> : <NotFound />;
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
  countries: readonly string[];
  price: number | null;
  freeFrom: number | null;
}

/** A way to get an order to the buyer, and what it costs. Without `delivery` it is a new one. */
function DeliveryForm({ shop, delivery }: { shop: Shop; delivery?: Delivery }) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const countryName = useCountryName();
  const [language] = useSite().languages;
  const { currency, deliverTo } = shop;
  const [id] = useState(() => delivery?.id ?? crypto.randomUUID());
  const title = delivery?.name[language] ?? text.add;

  const form = useForm<Values>({
    saved: {
      how: delivery?.collects ? "collect" : "send",
      name: delivery?.name ?? {},
      help: delivery?.help ?? {},
      countries: delivery && !delivery.collects ? delivery.countries : deliverTo,
      price: delivery?.price.$money[0] ?? null,
      freeFrom: delivery?.freeFrom?.$money[0] ?? null,
    },
    required: ["price"],
    check: ({ how, name, countries }) => ({
      name: name[language]?.trim() ? undefined : texts.form.missing,
      countries: how === "send" && !countries.length ? text.nowhere : undefined,
    }),
    save: async ({ how, name, help, countries, price, freeFrom }) => {
      await api.call("shop.save_delivery", {
        id,
        name: withoutEmpty(name),
        help: withoutEmpty(help),
        countries: how === "collect" ? [] : countries,
        collects: how === "collect",
        price: wireMoney(price ?? 0, currency),
        // What costs nothing can't become free.
        freeFrom: !price || freeFrom === null ? null : wireMoney(freeFrom, currency),
      });
      await refreshShopAndMoney(client);
    },
  });
  const goBack = () => navigate({ to: "/settings/delivery", ignoreBlocker: true });
  const collects = form.values.how === "collect";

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
          {!collects && deliverTo.length > 1 && (
            <ChecksField
              label={text.countries}
              choices={deliverTo.map((country) => ({
                value: country,
                label: countryName(country),
              }))}
              {...form.field("countries")}
            />
          )}
          <FieldRow>
            <MoneyField
              label={text.price}
              hint={text.priceHint}
              currency={currency}
              {...form.field("price")}
            />
            {form.values.price !== 0 && (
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
