import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectInput,
  SelectItem,
  SelectItemIndicator,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { getCountries } from "libphonenumber-js/min";
import { useMemo } from "react";

import { useUi } from "../app/context.ts";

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
  className?: string;
}

/** A country, found by its name in the language of the reader. */
export function CountrySelect({
  label,
  value,
  onChange,
  countries,
  textOf,
  className,
}: CountrySelectProps) {
  const { language, texts } = useUi();
  const items = useMemo(() => {
    const names = new Intl.DisplayNames([language], { type: "region" });
    return (countries ?? getCountries())
      .map((country) => ({ value: country, label: names.of(country) ?? country }))
      .toSorted((one, other) => one.label.localeCompare(other.label, language));
  }, [countries, language]);
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(country) => country && onChange(country)}
      placeholder={texts.form.choose}
      presentation="auto"
      announcement={texts.results}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue>{value !== null && textOf ? textOf(value) : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-[min(var(--available-height),20rem)] min-w-64">
        <SelectInput aria-label={texts.pick.search} placeholder={texts.pick.search} />
        <SelectEmpty>{texts.pick.nothing}</SelectEmpty>
        <SelectList>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value} label={item.label}>
              {item.label}
              <SelectItemIndicator />
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
