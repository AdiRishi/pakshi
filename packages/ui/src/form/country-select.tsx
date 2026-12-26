import { getCountries } from "libphonenumber-js/min";
import { useMemo } from "react";

import { useUi } from "../app/context.ts";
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

/** A country, found by its name in the language of the reader. */
export function CountrySelect({ countries, ...select }: CountrySelectProps) {
  const { language } = useUi();
  const choices = useMemo(() => {
    const names = new Intl.DisplayNames([language], { type: "region" });
    return (countries ?? getCountries())
      .map((country) => ({ value: country, label: names.of(country) ?? country }))
      .toSorted((one, other) => one.label.localeCompare(other.label, language));
  }, [countries, language]);
  return <SearchSelect {...select} choices={choices} />;
}
