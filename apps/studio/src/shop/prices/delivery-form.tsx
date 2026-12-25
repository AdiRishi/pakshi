import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { Checkbox } from "../../components/checkbox.tsx";
import { Choices } from "../../components/choices.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { useExplain } from "../../errors.ts";
import { Group } from "../../fields/group.tsx";
import { useSite, useSiteLanguageName, type Site } from "../../shell/site.ts";
import { useCountryName } from "../countries.ts";
import type { Delivery } from "../data.ts";
import { AmountField, useAmountTyped } from "./amount-field.tsx";
import { useSaving } from "./use-saving.ts";

interface DeliveryFormProps {
  shop: NonNullable<Site["shop"]>;
  /** Missing for a new one. */
  delivery?: Delivery;
  onClose: () => void;
}

type Translated = Delivery["name"];
const withoutEmpty = (texts: Translated): Translated =>
  Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim() !== ""));

/** A way to get an order to the buyer, and what it costs. */
export function DeliveryForm({ shop, delivery, onClose }: DeliveryFormProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const countryName = useCountryName();
  const { currency, deliverTo } = shop;
  const [id] = useState(() => delivery?.id ?? crypto.randomUUID());
  const [collects, setCollects] = useState(delivery?.collects ?? false);
  const [name, setName] = useState<Translated>(delivery?.name ?? {});
  const [help, setHelp] = useState<Translated>(delivery?.help ?? {});
  const [countries, setCountries] = useState<readonly string[]>(
    delivery?.collects === false ? delivery.countries : deliverTo,
  );
  const [price, setPrice] = useAmountTyped(currency, delivery?.price ?? null);
  const [freeFrom, setFreeFrom] = useAmountTyped(currency, delivery?.freeFrom ?? null);
  const [tried, setTried] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const save = useSaving("shop.save_delivery", onClose);

  const isUnnamed = !name[languages[0]]?.trim();
  const isNowhere = !collects && countries.length === 0;
  const isFine = !isUnnamed && !isNowhere && price.amount && freeFrom.amount !== undefined;
  const inLanguage = (label: string, language: string) =>
    languages.length > 1 ? `${label} (${languageName(language)})` : label;

  if (isDeleting && delivery) return <DeleteDelivery delivery={delivery} onClose={onClose} />;
  return (
    <FormDialog
      title={t(delivery ? "deliveries.change" : "deliveries.add")}
      description={delivery && t("deliveries.changeHelp")}
      action={t("common.save")}
      pending={save.isPending}
      problem={save.error ? explain(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!isFine || !price.amount || freeFrom.amount === undefined) return;
        save.mutate({
          id,
          name: withoutEmpty(name),
          help: withoutEmpty(help),
          countries: collects ? [] : countries,
          collects,
          price: price.amount,
          freeFrom: freeFrom.amount,
        });
      }}
    >
      <Choices
        label={t("deliveries.how")}
        value={collects ? "collect" : "send"}
        onChange={(next) => setCollects(next === "collect")}
        options={[
          { value: "send", label: t("deliveries.weSend") },
          { value: "collect", label: t("deliveries.theyCollect") },
        ]}
      />
      {languages.map((language, index) => (
        <TextField
          key={language}
          label={inLanguage(t("deliveries.name"), language)}
          tag={index ? t("fields.optional") : undefined}
          placeholder={t(collects ? "deliveries.nameExampleCollect" : "deliveries.nameExample")}
          value={name[language] ?? ""}
          onChange={({ target }) => setName({ ...name, [language]: target.value })}
          error={tried && index === 0 && isUnnamed ? t("fields.required") : undefined}
        />
      ))}
      {languages.map((language) => (
        <TextField
          key={language}
          label={inLanguage(t(collects ? "deliveries.where" : "deliveries.howLong"), language)}
          tag={t("fields.optional")}
          placeholder={t(collects ? "deliveries.whereExample" : "deliveries.howLongExample")}
          value={help[language] ?? ""}
          onChange={({ target }) => setHelp({ ...help, [language]: target.value })}
        />
      ))}
      {!collects && deliverTo.length > 1 && (
        <Group
          label={t("deliveries.countries")}
          error={tried && isNowhere ? t("deliveries.nowhere") : undefined}
        >
          <div className="mt-1 grid gap-2.5 sm:grid-cols-2">
            {deliverTo.map((country) => (
              <Checkbox
                key={country}
                label={countryName(country)}
                checked={countries.includes(country)}
                onChange={(isOn) =>
                  setCountries(
                    deliverTo.filter((one) => (one === country ? isOn : countries.includes(one))),
                  )
                }
              />
            ))}
          </div>
        </Group>
      )}
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <AmountField
          label={t("deliveries.price")}
          help={t("deliveries.priceHelp")}
          currency={currency}
          typed={price}
          onType={setPrice}
          tried={tried}
        />
        <AmountField
          label={t("deliveries.freeFromLabel")}
          help={t("deliveries.freeFromHelp")}
          currency={currency}
          typed={freeFrom}
          onType={setFreeFrom}
          isOptional
          tried={tried}
        />
      </div>
      {delivery && (
        <div>
          <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={() => setIsDeleting(true)}>
            {t("common.delete")}
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

function DeleteDelivery({ delivery, onClose }: { delivery: Delivery; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { languages } = useSite();
  const remove = useSaving("shop.delete_delivery", onClose);
  return (
    <FormDialog
      title={t("common.deleteTitle", { title: delivery.name[languages[0]] })}
      description={t("deliveries.deleteHelp")}
      action={t("common.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate({ id: delivery.id })}
    />
  );
}
