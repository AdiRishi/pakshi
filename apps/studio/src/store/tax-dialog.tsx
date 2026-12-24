import type { CommerceOverview as Overview, TaxRule } from "@pakshi/staff";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { Select } from "../components/select.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { useLocale } from "../i18n/index.ts";
import { currencyName, decimalInput, parseDecimal } from "../money.ts";
import {
  countryOptions,
  mainRegion,
  maxName,
  regionName,
  regionsOf,
  sameRegion,
  standardTax,
  type Region,
} from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";

interface TaxDialogProps {
  overview: Overview;
  /** Missing for a new region, which its tax rule creates. */
  region: Region | undefined;
  tax: TaxRule | undefined;
  onClose: () => void;
}

export function TaxDialog({ overview, region, tax, onClose }: TaxDialogProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const regions = regionsOf(overview);
  const save = useSave({
    operation: "saveTax",
    send: (input: Input<"saveTax">, idempotencyKey) =>
      api.commerce("saveTax", { ...input, idempotencyKey }),
    done: t(region ? "store.tax.saved" : "store.region.saved"),
    onSaved: onClose,
  });
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        market: region?.market ?? "",
        currency: region?.currency ?? mainRegion(overview)?.currency ?? "",
        country: tax?.country ?? "",
        mode: tax?.mode ?? "inclusive",
        rates: tax
          ? Object.entries(tax.rates).map(([taxClass, rateBps]) => ({
              taxClass,
              rate: decimalInput(rateBps, 2),
            }))
          : [{ taxClass: standardTax, rate: "" }],
        taxShipping: tax?.taxShipping ?? true,
      },
      revision: tax?.revision ?? null,
    },
    save.conflicted,
  );
  const { currency, country, mode, taxShipping } = fields;
  const market = fields.market.trim();
  const rates = fields.rates.map(({ taxClass, rate }) => ({
    taxClass: taxClass.trim().toLowerCase(),
    rateBps: parseDecimal(rate, 2),
  }));
  const validRate = (rateBps: number | undefined) => rateBps !== undefined && rateBps <= 10_000;
  const validClass = (taxClass: string) =>
    taxClass !== "" && rates.filter((other) => other.taxClass === taxClass).length === 1;
  const validRates = rates.every(
    ({ taxClass, rateBps }) => validClass(taxClass) && validRate(rateBps),
  );
  const editRate = (index: number, change: Partial<(typeof fields.rates)[number]>) =>
    edit({ rates: fields.rates.map((row, at) => (at === index ? { ...row, ...change } : row)) });
  const taken = !region && regions.some((other) => sameRegion(other, { market, currency }));
  const countries = countryOptions(locale);
  const currencies = Intl.supportedValuesOf("currency")
    .map((code) => ({ code, name: currencyName(code, locale) }))
    .sort((left, right) => left.name.localeCompare(right.name, locale));

  function submit() {
    check();
    if (!market || !currency || !country || !validRates || taken) return;
    const saved = rates.map(({ taxClass, rateBps = 0 }) => [taxClass, rateBps] as const);
    save.mutate({
      market,
      currency,
      country,
      mode,
      rates: Object.fromEntries(saved),
      taxShipping,
      revision,
    });
  }

  function marketProblem() {
    if (!checked) return undefined;
    if (!market) return t("store.region.nameRequired");
    return taken ? t("store.region.taken") : undefined;
  }

  return (
    <FormDialog
      title={
        region ? t("store.tax.editTitle", { region: regionName(region) }) : t("store.region.add")
      }
      action={t(region ? "store.tax.save" : "store.region.create")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
    >
      {!region && (
        <>
          <TextField
            label={t("store.region.name")}
            help={t("store.region.nameHelp")}
            value={fields.market}
            maxLength={maxName}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={({ target }) => edit({ market: target.value })}
            error={marketProblem()}
          />
          <Field
            label={t("store.region.currency")}
            error={checked && !currency ? t("store.region.currencyRequired") : undefined}
          >
            {(control) => (
              <Select
                {...control}
                value={currency}
                onChange={({ target }) => edit({ currency: target.value })}
              >
                <option value="">{t("store.region.choose")}</option>
                {currencies.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {`${name} (${code})`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </>
      )}
      <Field
        label={t("store.tax.country")}
        help={t("store.tax.countryHelp")}
        error={checked && !country ? t("store.tax.countryRequired") : undefined}
      >
        {(control) => (
          <Select
            {...control}
            value={country}
            onChange={({ target }) => edit({ country: target.value })}
          >
            <option value="">{t("store.region.choose")}</option>
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <fieldset className="grid min-w-0 gap-3">
        <legend className="mb-1.5 font-medium">{t("store.tax.rates")}</legend>
        <p className="text-muted -mt-1.5 text-pretty">{t("store.tax.ratesHelp")}</p>
        {fields.rates.map(({ taxClass, rate }, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-start gap-3">
            <TextField
              label={t("store.tax.class")}
              value={taxClass}
              maxLength={maxName}
              autoComplete="off"
              onChange={({ target }) => editRate(index, { taxClass: target.value })}
              error={
                checked && !validClass(rates[index]?.taxClass ?? "")
                  ? t("store.tax.classRequired")
                  : undefined
              }
            />
            <UnitField
              label={t("store.tax.rate")}
              unit="%"
              value={rate}
              onChange={({ target }) => editRate(index, { rate: target.value })}
              error={
                checked && !validRate(rates[index]?.rateBps)
                  ? t("store.tax.rateRequired")
                  : undefined
              }
            />
            <div className="pt-7">
              <IconButton
                label={t("store.tax.removeRate", { name: taxClass })}
                disabled={fields.rates.length === 1}
                focusableWhenDisabled
                onClick={() => edit({ rates: fields.rates.filter((_, at) => at !== index) })}
              >
                <Trash2 aria-hidden />
              </IconButton>
            </div>
          </div>
        ))}
        <div>
          <Button
            icon={<Plus aria-hidden />}
            onClick={() => edit({ rates: [...fields.rates, { taxClass: "", rate: "" }] })}
          >
            {t("store.tax.addRate")}
          </Button>
        </div>
      </fieldset>
      <Segments
        label={t("store.tax.mode")}
        value={mode}
        onChange={(next) => edit({ mode: next })}
        options={[
          { value: "inclusive", label: t("store.tax.inclusive") },
          { value: "exclusive", label: t("store.tax.exclusive") },
        ]}
      />
      <Checkbox
        label={t("store.tax.shipping")}
        checked={taxShipping}
        onChange={(next) => edit({ taxShipping: next })}
      />
    </FormDialog>
  );
}
