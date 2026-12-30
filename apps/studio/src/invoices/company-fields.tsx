import { AddressField, TextField, type FormField } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { numbersOf, registeredIn, type Company } from "./company.ts";
import { words } from "./words.ts";

interface CompanyFieldsProps extends Pick<FormField<Company>, "value" | "onChange"> {
  /** The mistake at a part, such as `name` or `numbers.VAT`. */
  mistakeAt: (part: string) => string | undefined;
}

/** The legal name, the billing address and the registration numbers of a company. */
export function CompanyFields({ value: company, onChange, mistakeAt }: CompanyFieldsProps) {
  const text = useWords(words);
  const { name, country, registered } = company;
  const { place, numbers } = registeredIn(company);
  return (
    <>
      <TextField
        label={text.companyName}
        value={name}
        onChange={(next) => onChange({ ...company, name: next })}
        error={mistakeAt("name")}
        isRequired
      />
      <AddressField
        label={text.companyAddress}
        value={place}
        onChange={(next) => {
          const known = registered[next.country];
          const kept =
            next.country === country
              ? { place: next, numbers }
              : (known ?? { place: next, numbers: {} });
          onChange({
            ...company,
            country: next.country,
            registered: { ...registered, [next.country]: kept },
          });
        }}
        isRequired
      />
      {numbersOf(company).map(({ name: label, number, example, isNeeded }) => (
        <TextField
          key={`${country} ${label}`}
          label={label}
          hint={text.numberHint(example, isNeeded)}
          value={number}
          onChange={(next) =>
            onChange({
              ...company,
              registered: {
                ...registered,
                [country]: { place, numbers: { ...numbers, [label]: next } },
              },
            })
          }
          error={mistakeAt(`numbers.${label}`)}
          isRequired={isNeeded}
        />
      ))}
    </>
  );
}
