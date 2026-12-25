import { Field as BaseField } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  AsYouType,
  getCountryCallingCode,
  isPossiblePhoneNumber,
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js/min";
import { useState } from "react";

import { useUi } from "../app/context.ts";
import { CountrySelect } from "./country-select.tsx";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { Unreadable } from "./unreadable.tsx";
import { useHasLeft } from "./use-has-left.ts";

interface PhoneFieldProps extends FieldProps<string> {
  /** Where a number without a country code is from, such as "MU". */
  country: string;
}

/** Without the country code if it is clear which country has the number. */
const write = (number: PhoneNumber) =>
  number.country ? number.formatNational() : number.formatInternational();

/** A phone number with its country code and nothing between the digits, such as "+23057123456". */
export function PhoneField({ country: home, ...field }: PhoneFieldProps) {
  const { texts } = useUi();
  const known = parsePhoneNumberFromString(field.value);
  const [draft, setDraft] = useState({
    text: known ? write(known) : field.value,
    country: known?.country ?? (isSupportedCountry(home) ? home : "GB"),
    value: field.value,
  });
  const { hasLeft, onBlur } = useHasLeft();
  // Somebody else set the number, such as a form that was discarded.
  const shown =
    draft.value === field.value
      ? draft
      : {
          text: known ? write(known) : field.value,
          country: known?.country ?? draft.country,
        };

  function change(text: string, chosen: CountryCode) {
    const number = new AsYouType(chosen);
    number.input(text);
    // Somebody who begins with "+" and another country's code says themselves where it is from.
    const isFromChosen = number.getCallingCode() === getCountryCallingCode(chosen);
    const country = isFromChosen ? chosen : (number.getCountry() ?? chosen);
    const value = number.getNumberValue() ?? text;
    setDraft({ text, country, value });
    field.onChange(value);
  }

  /** Keeps the digits, and takes the country code away that somebody typed for another country. */
  function chooseCountry(country: string) {
    if (!isSupportedCountry(country)) return;
    const typed = new AsYouType(shown.country);
    typed.input(shown.text);
    const code = typed.getCallingCode() ?? getCountryCallingCode(shown.country);
    change(typed.getNumberValue()?.slice(code.length + 1) ?? shown.text, country);
  }

  return (
    <Field {...frameOf(field)}>
      <div className="flex gap-1" onBlur={onBlur}>
        {/* A field of its own, so that the label of this one belongs to the number. */}
        <BaseField className="shrink-0">
          <CountrySelect
            label={texts.phone.country}
            value={shown.country}
            onChange={chooseCountry}
            textOf={(country) =>
              isSupportedCountry(country)
                ? `${country} +${getCountryCallingCode(country)}`
                : country
            }
            className="w-28"
          />
        </BaseField>
        <Input
          type="tel"
          autoComplete="tel"
          dir="ltr"
          className="text-start"
          value={shown.text}
          aria-required={field.isRequired}
          onValueChange={(text) => change(text, shown.country)}
          onBlur={() => {
            const number = parsePhoneNumberFromString(field.value);
            if (number) setDraft({ ...shown, text: write(number), value: field.value });
          }}
        />
      </div>
      {field.value !== "" && !isPossiblePhoneNumber(field.value) && (
        <Unreadable isShown={hasLeft}>{texts.phone.unreadable}</Unreadable>
      )}
    </Field>
  );
}
