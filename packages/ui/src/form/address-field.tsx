import { needsPostcode } from "@repo/definition/values";
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";

import { useUi } from "../app/context.ts";
import { CountrySelect } from "./country-select.tsx";
import { Field, TheirChange, type FieldProps } from "./field.tsx";
import { FieldRow } from "./form.tsx";
import { TextField } from "./text-field.tsx";

export interface Address {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  /** A state or a province, where the post needs it. */
  readonly region: string;
  readonly postcode: string;
  /** Such as "MU". */
  readonly country: string;
}

/** Where the post, or the tax, needs to know the state or the province. */
const withRegions = new Set(["AE", "AR", "AU", "BR", "CA", "IN", "MX", "MY", "NG", "US"]);

/** What an address can't go without in its country, for the check of a form. */
export const missingInAddress = (address: Address) =>
  (
    [
      "country",
      "line1",
      "city",
      ...(withRegions.has(address.country) ? (["region"] as const) : []),
      ...(needsPostcode(address.country) ? (["postcode"] as const) : []),
    ] as const
  ).filter((part) => !address[part].trim());

interface AddressFieldProps extends Omit<FieldProps<Address>, "isLabelHidden"> {
  /** Only these, such as where a shop delivers. */
  countries?: readonly string[];
  /** What is wrong with one part, such as `(part) => form.mistakeAt(`address.${part}`)`. */
  mistakeAt?: (part: keyof Address) => string | undefined;
}

/** An address with the names and the parts that it has in its country. */
export function AddressField({
  label,
  hint,
  value,
  onChange,
  countries,
  mistakeAt,
  isRequired = false,
  isDisabled = false,
  error,
  onTakeTheirs,
}: AddressFieldProps) {
  const { texts } = useUi();
  const { country } = value;
  const part = (name: keyof Address) => ({
    value: value[name],
    onChange: (text: string) => onChange({ ...value, [name]: text }),
    error: mistakeAt?.(name),
  });
  return (
    <FieldSet disabled={isDisabled}>
      <FieldLegend>{label}</FieldLegend>
      {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
      {error !== undefined && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <TheirChange onTakeTheirs={onTakeTheirs} />
      <FieldGroup>
        <Field label={texts.address.country} error={mistakeAt?.("country")} isRequired={isRequired}>
          <CountrySelect
            value={country || null}
            countries={countries}
            onChange={part("country").onChange}
          />
        </Field>
        <TextField
          {...part("line1")}
          label={texts.address.line1}
          autoComplete="address-line1"
          isRequired={isRequired}
        />
        <TextField {...part("line2")} label={texts.address.line2} autoComplete="address-line2" />
        <FieldRow>
          <TextField
            {...part("city")}
            label={texts.address.city}
            autoComplete="address-level2"
            isRequired={isRequired}
          />
          {withRegions.has(country) && (
            <TextField
              {...part("region")}
              label={texts.address.region(country)}
              autoComplete="address-level1"
              isRequired={isRequired}
            />
          )}
          <TextField
            {...part("postcode")}
            label={texts.address.postcode(country)}
            autoComplete="postal-code"
            isRequired={isRequired && needsPostcode(country)}
          />
        </FieldRow>
      </FieldGroup>
    </FieldSet>
  );
}
