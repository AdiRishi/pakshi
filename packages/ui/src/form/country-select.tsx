import { foldText } from "@repo/definition";
import { getCountries } from "libphonenumber-js/min";
import { useMemo } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { PickSeveralField } from "./pick-field.tsx";
import { SearchSelect } from "./search-select.tsx";

interface CountrySelectProps {
  /** Its name, where no field around it has a label. */
  label?: string;
  /** Such as "MU". */
  value: string | null;
  onChange: (country: string) => void;
  /** Only these, such as where a shop delivers. Every country if nothing is here. */
  countries?: readonly string[] | undefined;
  /** What the closed list shows instead of the name. */
  textOf?: (country: string) => string;
  isRequired?: boolean;
  className?: string;
}

interface CountryFieldProps extends FieldProps<string>, Pick<CountrySelectProps, "countries"> {}

/** A country by itself, without the rest of an address. */
export const CountryField = ({ countries, ...field }: CountryFieldProps) => (
  <Field {...frameOf(field)}>
    <CountrySelect
      value={field.value || null}
      onChange={field.onChange}
      countries={countries}
      isRequired={field.isRequired ?? false}
    />
  </Field>
);

/** Any number of countries, such as those of a market. */
export function CountriesField(field: FieldProps<readonly string[]>) {
  const choices = useCountries();
  const { value } = field;
  return (
    <PickSeveralField
      {...field}
      value={value.map((one) => choices.find((choice) => choice.value === one) ?? nameless(one))}
      onChange={(chosen) => field.onChange(chosen.map((one) => one.value))}
      search={async (typed) => {
        const wanted = foldText(typed.trim());
        const items = choices.filter(({ label }) => foldText(label).includes(wanted));
        return { items, hasMore: false };
      }}
    />
  );
}

const nameless = (country: string) => ({ value: country, label: country });

/** Every country, or only these, by their names in the language of the reader. */
function useCountries(countries?: readonly string[]) {
  const { language } = useUi();
  return useMemo(() => {
    const names = new Intl.DisplayNames([language], { type: "region" });
    return (countries ?? getCountries())
      .map((country) => ({ value: country, label: names.of(country) ?? country }))
      .toSorted((one, other) => one.label.localeCompare(other.label, language));
  }, [countries, language]);
}

/** A country, found by its name in the language of the reader. */
export function CountrySelect({ countries, ...select }: CountrySelectProps) {
  const choices = useCountries(countries);
  return <SearchSelect {...select} choices={choices} />;
}
