import type { CommerceOverview as Overview, TaxRule } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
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
      api.commerce.saveTax({ ...input, idempotencyKey }),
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
        rate: tax ? decimalInput(tax.rateBps, 2) : "",
        taxShipping: tax?.taxShipping ?? true,
      },
      revision: tax?.revision ?? null,
    },
    save.conflicted,
  );
  const { currency, country, mode, taxShipping } = fields;
  const market = fields.market.trim();
  const rateBps = parseDecimal(fields.rate, 2);
  const validRate = rateBps !== undefined && rateBps <= 10_000;
  const taken = !region && regions.some((other) => sameRegion(other, { market, currency }));
  const countries = countryOptions(locale);
  const currencies = Intl.supportedValuesOf("currency")
    .map((code) => ({ code, name: currencyName(code, locale) }))
    .sort((left, right) => left.name.localeCompare(right.name, locale));

  function submit() {
    check();
    if (!market || !currency || !country || !validRate || taken) return;
    save.mutate({ market, currency, country, mode, rateBps, taxShipping, revision });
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
      <UnitField
        label={t("store.tax.rate")}
        help={t("store.tax.rateHelp")}
        unit="%"
        value={fields.rate}
        onChange={({ target }) => edit({ rate: target.value })}
        error={checked && !validRate ? t("store.tax.rateRequired") : undefined}
      />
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
